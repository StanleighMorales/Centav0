import { getDatabase } from '../../db/database';
import { newId } from '../../utils/id';
import { nowIso } from '../../utils/date';
import { roundCentavos } from '../../utils/currency';
import { FIXED_USER_ID } from '../../constants/user';
import { syncLinkedCreditDebt } from './creditSync';
import type { DebtPayment, CreateDebtPaymentInput } from '../../domain/types';

type DebtPaymentFilter = { from?: string; to?: string };

function rowToPayment(row: any): DebtPayment {
  return {
    id: row.id, userId: row.userId, debtId: row.debtId,
    date: row.date, amount: row.amount, accountId: row.accountId ?? null,
    createdAt: row.createdAt, updatedAt: row.updatedAt,
    deletedAt: row.deletedAt ?? null,
    isDirty: row.isDirty === 1, syncedAt: row.syncedAt ?? null,
  };
}

export class SqliteDebtPaymentRepository {
  async list(filter?: DebtPaymentFilter): Promise<DebtPayment[]> {
    const db = await getDatabase();
    const conditions = ['userId = ?', 'deletedAt IS NULL'];
    const params: any[] = [FIXED_USER_ID];
    if (filter?.from) { conditions.push('date >= ?'); params.push(filter.from); }
    if (filter?.to) { conditions.push('date <= ?'); params.push(filter.to); }
    const rows = await db.getAllAsync<any>(
      `SELECT * FROM debt_payments WHERE ${conditions.join(' AND ')} ORDER BY date DESC`,
      params,
    );
    return rows.map(rowToPayment);
  }

  async listByDebt(debtId: string): Promise<DebtPayment[]> {
    const db = await getDatabase();
    const rows = await db.getAllAsync<any>(
      `SELECT * FROM debt_payments WHERE debtId = ? AND userId = ? AND deletedAt IS NULL ORDER BY date DESC`,
      [debtId, FIXED_USER_ID],
    );
    return rows.map(rowToPayment);
  }

  async getById(id: string): Promise<DebtPayment | null> {
    const db = await getDatabase();
    const row = await db.getFirstAsync<any>(
      `SELECT * FROM debt_payments WHERE id = ? AND userId = ? AND deletedAt IS NULL`,
      [id, FIXED_USER_ID],
    );
    return row ? rowToPayment(row) : null;
  }

  async create(debtId: string, input: CreateDebtPaymentInput): Promise<DebtPayment> {
    const db = await getDatabase();
    const id = newId();
    const now = nowIso();
    const amount = roundCentavos(input.amount);
    if (!Number.isFinite(amount) || amount <= 0) throw new Error('Enter a payment amount');
    const debt = await db.getFirstAsync<any>(
      `SELECT outstandingBalance, linkedAccountId FROM debts WHERE id = ? AND userId = ? AND deletedAt IS NULL`,
      [debtId, FIXED_USER_ID],
    );
    if (!debt) throw new Error(`Debt ${debtId} not found`);
    if (amount > roundCentavos(debt.outstandingBalance)) throw new Error('Payment exceeds remaining debt');
    const account = await db.getFirstAsync<any>(
      `SELECT currentBalance FROM accounts WHERE id = ? AND userId = ? AND deletedAt IS NULL`,
      [input.accountId, FIXED_USER_ID],
    );
    if (!account) throw new Error(`Account ${input.accountId} not found`);
    if (amount > roundCentavos(account.currentBalance)) {
      throw new Error('Payment exceeds account balance');
    }
    await db.withTransactionAsync(async () => {
      if (input.fundId) {
        // Consume the reservation atomically: a failed payment must leave the fund untouched.
        const released = await db.runAsync(
          `UPDATE fund_holdings SET amount = ROUND(amount - ?, 2), updatedAt = ?, isDirty = 1
           WHERE fundId = ? AND accountId = ? AND userId = ? AND deletedAt IS NULL AND ROUND(amount, 2) >= ?
           AND EXISTS (SELECT 1 FROM funds WHERE id = ? AND userId = ? AND deletedAt IS NULL)`,
          [amount, now, input.fundId, input.accountId, FIXED_USER_ID, amount, input.fundId, FIXED_USER_ID],
        );
        if (released.changes !== 1) throw new Error('This fund cannot cover the payment from this account');
      }
      await db.runAsync(
        `INSERT INTO debt_payments (id, userId, debtId, date, amount, accountId, createdAt, updatedAt, deletedAt, isDirty, syncedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, NULL)`,
        [id, FIXED_USER_ID, debtId, input.date, amount, input.accountId, now, now],
      );
      // Deduct from outstanding balance; mark Paid if it reaches zero
      await db.runAsync(
        `UPDATE debts SET
           outstandingBalance = MAX(0, outstandingBalance - ?),
           status = CASE WHEN (outstandingBalance - ?) <= 0 THEN 'Paid' ELSE status END,
           updatedAt = ?, isDirty = 1
         WHERE id = ? AND userId = ?`,
        [amount, amount, now, debtId, FIXED_USER_ID],
      );
      // Deduct payment from account
      await db.runAsync(
        `UPDATE accounts SET currentBalance = currentBalance - ?, updatedAt = ?, isDirty = 1 WHERE id = ? AND userId = ?`,
        [amount, now, input.accountId, FIXED_USER_ID],
      );
      if (debt.linkedAccountId) {
        // Paying off a Credit Card's linked debt frees up that much credit again.
        await db.runAsync(
          `UPDATE accounts SET currentBalance = currentBalance + ?, updatedAt = ?, isDirty = 1 WHERE id = ? AND userId = ?`,
          [amount, now, debt.linkedAccountId, FIXED_USER_ID],
        );
        await syncLinkedCreditDebt(db, debt.linkedAccountId);
      }
      await syncLinkedCreditDebt(db, input.accountId);
    });
    const created = await this.getById(id);
    if (!created) throw new Error('DebtPayment creation failed silently');
    return created;
  }

  async softDelete(id: string): Promise<void> {
    const payment = await this.getById(id);
    if (!payment) return;
    const db = await getDatabase();
    const now = nowIso();
    const debt = await db.getFirstAsync<any>(
      `SELECT linkedAccountId FROM debts WHERE id = ? AND userId = ?`,
      [payment.debtId, FIXED_USER_ID],
    );
    await db.withTransactionAsync(async () => {
      await db.runAsync(
        `UPDATE debt_payments SET deletedAt = ?, updatedAt = ?, isDirty = 1 WHERE id = ? AND userId = ?`,
        [now, now, id, FIXED_USER_ID],
      );
      // Legacy: payments made before credit statements settled individual charges; un-settle those.
      await db.runAsync(
        `UPDATE transactions SET settledAt = NULL, settledPaymentId = NULL, updatedAt = ?, isDirty = 1 WHERE settledPaymentId = ? AND userId = ?`,
        [now, id, FIXED_USER_ID],
      );
      // Restore outstanding balance and reopen debt
      await db.runAsync(
        `UPDATE debts SET
           outstandingBalance = outstandingBalance + ?,
           status = CASE WHEN status = 'Paid' THEN 'Open' ELSE status END,
           updatedAt = ?, isDirty = 1
         WHERE id = ? AND userId = ?`,
        [payment.amount, now, payment.debtId, FIXED_USER_ID],
      );
      // Restore account balance
      if (payment.accountId) {
        await db.runAsync(
          `UPDATE accounts SET currentBalance = currentBalance + ?, updatedAt = ?, isDirty = 1 WHERE id = ? AND userId = ?`,
          [payment.amount, now, payment.accountId, FIXED_USER_ID],
        );
      }
      if (debt?.linkedAccountId) {
        // Undo the credit this payment freed up on the card.
        await db.runAsync(
          `UPDATE accounts SET currentBalance = currentBalance - ?, updatedAt = ?, isDirty = 1 WHERE id = ? AND userId = ?`,
          [payment.amount, now, debt.linkedAccountId, FIXED_USER_ID],
        );
        await syncLinkedCreditDebt(db, debt.linkedAccountId);
      }
      if (payment.accountId) await syncLinkedCreditDebt(db, payment.accountId);
    });
  }
}
