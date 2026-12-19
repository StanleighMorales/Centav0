import { getDatabase } from '../../db/database';
import { newId } from '../../utils/id';
import { nowIso } from '../../utils/date';
import { roundCentavos, formatPHP } from '../../utils/currency';
import { FIXED_USER_ID } from '../../constants/user';
import { syncLinkedCreditDebt } from './creditSync';
import { takeFromFund, returnToFund } from './fundHoldings';
import { balanceChanges, overdraws } from '../../utils/accounts';
import type { Transaction, CreateTransactionInput, UpdateTransactionInput, TransactionFilter, CreateTransferInput } from '../../domain/types';

function rowToTransaction(row: any): Transaction {
  return {
    id: row.id, userId: row.userId, date: row.date,
    amount: row.amount, type: row.type,
    categoryId: row.categoryId ?? null,
    accountId: row.accountId,
    toAccountId: row.toAccountId ?? null,
    note: row.note ?? null,
    receiptUri: row.receiptUri ?? null,
    settledAt: row.settledAt ?? null,
    installmentMonths: row.installmentMonths ?? null,
    fundId: row.fundId ?? null,
    createdAt: row.createdAt, updatedAt: row.updatedAt,
    deletedAt: row.deletedAt ?? null,
    isDirty: row.isDirty === 1, syncedAt: row.syncedAt ?? null,
  };
}

// Income adds to balance, Expense subtracts. Transfer legs are applied
// explicitly by createTransfer/update/softDelete — delta() is not used for them.
function delta(type: string, amount: number): number {
  return type === 'Income' ? amount : -amount;
}

/** Refused for lack of money, not because something broke. */
export class NotEnoughError extends Error {}

// Cash and e-wallets can't be overspent, and a credit line can't go past its limit (its balance is available credit).
function notEnough(account: { name: string; currentBalance: number; allowsOverdraft: number }): Error {
  return new NotEnoughError(
    account.allowsOverdraft === 1
      ? 'Expense exceeds available credit'
      : `Only ${formatPHP(Math.max(0, account.currentBalance))} left in ${account.name}`,
  );
}

export class SqliteTransactionRepository {
  async list(filter?: TransactionFilter): Promise<Transaction[]> {
    const db = await getDatabase();
    const conditions = ['userId = ?', 'deletedAt IS NULL'];
    const params: any[] = [FIXED_USER_ID];
    if (filter?.from)       { conditions.push('date >= ?');       params.push(filter.from); }
    if (filter?.to)         { conditions.push('date <= ?');       params.push(filter.to); }
    if (filter?.type)       { conditions.push('type = ?');        params.push(filter.type); }
    if (filter?.categoryId) { conditions.push('categoryId = ?'); params.push(filter.categoryId); }
    if (filter?.accountId)  { conditions.push('accountId = ?');  params.push(filter.accountId); }
    const rows = await db.getAllAsync<any>(
      `SELECT * FROM transactions WHERE ${conditions.join(' AND ')} ORDER BY date DESC, createdAt DESC`,
      params,
    );
    return rows.map(rowToTransaction);
  }

  async listDeleted(): Promise<Transaction[]> {
    const db = await getDatabase();
    const rows = await db.getAllAsync<any>(
      `SELECT * FROM transactions WHERE userId = ? AND deletedAt IS NOT NULL ORDER BY deletedAt DESC`,
      [FIXED_USER_ID],
    );
    return rows.map(rowToTransaction);
  }

  async getById(id: string): Promise<Transaction | null> {
    const db = await getDatabase();
    const row = await db.getFirstAsync<any>(
      `SELECT * FROM transactions WHERE id = ? AND userId = ? AND deletedAt IS NULL`,
      [id, FIXED_USER_ID],
    );
    return row ? rowToTransaction(row) : null;
  }

  async create(input: CreateTransactionInput, recurringRuleId?: string): Promise<Transaction> {
    const db = await getDatabase();
    const id = newId();
    const now = nowIso();
    const amount = roundCentavos(input.amount);
    if (input.type === 'Expense') {
      const account = await db.getFirstAsync<any>(
        `SELECT name, currentBalance, allowsOverdraft FROM accounts WHERE id = ? AND userId = ? AND deletedAt IS NULL`,
        [input.accountId, FIXED_USER_ID],
      );
      if (!account) throw new Error(`Account ${input.accountId} not found`);
      if (amount > roundCentavos(account.currentBalance)) throw notEnough(account);
    }
    if (input.fundId && input.type !== 'Expense') throw new Error('Only expenses can be paid from a fund');
    await db.withTransactionAsync(async () => {
      if (input.fundId) await takeFromFund(db, input.fundId, input.accountId, amount);
      await db.runAsync(
        `INSERT INTO transactions (id, userId, date, amount, type, categoryId, accountId, toAccountId, note, receiptUri, installmentMonths, fundId, createdAt, updatedAt, deletedAt, isDirty, syncedAt)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, NULL, 1, NULL)`,
        [
          id, FIXED_USER_ID, input.date, amount, input.type, input.categoryId ?? null, input.accountId,
          input.note ?? null, input.receiptUri ?? null, input.installmentMonths ?? null, input.fundId ?? null, now, now,
        ],
      );
      await db.runAsync(
        `UPDATE accounts SET currentBalance = currentBalance + ?, updatedAt = ?, isDirty = 1 WHERE id = ? AND userId = ?`,
        [delta(input.type, amount), now, input.accountId, FIXED_USER_ID],
      );
      await syncLinkedCreditDebt(db, input.accountId);
      // In this same transaction: a bill posted but not marked would post again on the next pass.
      if (recurringRuleId) {
        await db.runAsync(
          `UPDATE recurring_transactions SET lastMaterializedDate = ?, isDirty = 1 WHERE id = ? AND userId = ?`,
          [input.date, recurringRuleId, FIXED_USER_ID],
        );
      }
    });
    const created = await this.getById(id);
    if (!created) throw new Error('Transaction creation failed silently');
    return created;
  }

  async createTransfer(input: CreateTransferInput): Promise<Transaction> {
    if (input.accountId === input.toAccountId) {
      throw new Error('Source and destination accounts must be different');
    }
    const db = await getDatabase();
    const id = newId();
    const now = nowIso();
    const amount = roundCentavos(input.amount);
    const source = await db.getFirstAsync<any>(
      `SELECT currentBalance FROM accounts WHERE id = ? AND userId = ? AND deletedAt IS NULL`,
      [input.accountId, FIXED_USER_ID],
    );
    if (!source) throw new Error(`Account ${input.accountId} not found`);
    const dest = await db.getFirstAsync<any>(
      `SELECT id FROM accounts WHERE id = ? AND userId = ? AND deletedAt IS NULL`,
      [input.toAccountId, FIXED_USER_ID],
    );
    if (!dest) throw new Error(`Account ${input.toAccountId} not found`);
    if (amount > roundCentavos(source.currentBalance)) {
      throw new Error('Transfer exceeds source account balance');
    }
    await db.withTransactionAsync(async () => {
      await db.runAsync(
        `INSERT INTO transactions (id, userId, date, amount, type, categoryId, accountId, toAccountId, note, receiptUri, createdAt, updatedAt, deletedAt, isDirty, syncedAt)
         VALUES (?, ?, ?, ?, 'Transfer', NULL, ?, ?, ?, NULL, ?, ?, NULL, 1, NULL)`,
        [id, FIXED_USER_ID, input.date, amount, input.accountId, input.toAccountId, input.note ?? null, now, now],
      );
      await db.runAsync(
        `UPDATE accounts SET currentBalance = currentBalance - ?, updatedAt = ?, isDirty = 1 WHERE id = ? AND userId = ?`,
        [amount, now, input.accountId, FIXED_USER_ID],
      );
      await db.runAsync(
        `UPDATE accounts SET currentBalance = currentBalance + ?, updatedAt = ?, isDirty = 1 WHERE id = ? AND userId = ?`,
        [amount, now, input.toAccountId, FIXED_USER_ID],
      );
      await syncLinkedCreditDebt(db, input.accountId);
      await syncLinkedCreditDebt(db, input.toAccountId);
    });
    const created = await this.getById(id);
    if (!created) throw new Error('Transfer creation failed silently');
    return created;
  }

  async update(id: string, input: UpdateTransactionInput): Promise<Transaction> {
    const existing = await this.getById(id);
    if (!existing) throw new Error(`Transaction ${id} not found`);
    if (existing.type === 'Transfer' || input.type === 'Transfer') {
      throw new Error('Transfers cannot be edited — delete and recreate instead');
    }
    const db = await getDatabase();
    const now = nowIso();
    const newAmount = roundCentavos(input.amount ?? existing.amount);
    const newType = input.type ?? existing.type;
    const newAccountId = input.accountId ?? existing.accountId;
    // Each touched account's balance after the edit. Below zero is refused, unless the edit leaves it better off
    // (shrinking a past expense on an account that's already negative is fine).
    const changes = balanceChanges(existing, { accountId: newAccountId, type: newType, amount: newAmount });
    for (const [accountId, change] of changes) {
      const account = await db.getFirstAsync<any>(
        `SELECT name, currentBalance, allowsOverdraft FROM accounts WHERE id = ? AND userId = ? AND deletedAt IS NULL`,
        [accountId, FIXED_USER_ID],
      );
      if (!account) throw new Error(`Account ${accountId} not found`);
      if (overdraws(account.currentBalance, change)) throw notEnough(account);
    }
    // A fund-paid expense keeps its fund in step: the old amount goes back, the new one comes out.
    // Changed to income, it stops being fund spending. A deleted fund already released its money: leave it be.
    const fundLive = existing.fundId
      ? (await db.getFirstAsync<any>(`SELECT 1 FROM funds WHERE id = ? AND userId = ? AND deletedAt IS NULL`, [existing.fundId, FIXED_USER_ID])) != null
      : false;
    const newFundId = fundLive && newType === 'Expense' ? existing.fundId : fundLive ? null : existing.fundId;
    await db.withTransactionAsync(async () => {
      if (fundLive) {
        await returnToFund(db, existing.fundId!, existing.accountId, existing.amount);
        if (newFundId) await takeFromFund(db, newFundId, newAccountId, newAmount);
      }
      // Reverse old effect on old account
      await db.runAsync(
        `UPDATE accounts SET currentBalance = currentBalance + ?, updatedAt = ?, isDirty = 1 WHERE id = ? AND userId = ?`,
        [-delta(existing.type, existing.amount), now, existing.accountId, FIXED_USER_ID],
      );
      // Apply new effect on (possibly new) account
      await db.runAsync(
        `UPDATE accounts SET currentBalance = currentBalance + ?, updatedAt = ?, isDirty = 1 WHERE id = ? AND userId = ?`,
        [delta(newType, newAmount), now, newAccountId, FIXED_USER_ID],
      );
      await db.runAsync(
        `UPDATE transactions SET date = ?, amount = ?, type = ?, categoryId = ?, accountId = ?, note = ?, receiptUri = ?,
           installmentMonths = ?, fundId = ?, updatedAt = ?, isDirty = 1
         WHERE id = ? AND userId = ?`,
        [
          input.date ?? existing.date, newAmount, newType,
          input.categoryId ?? existing.categoryId, newAccountId,
          'note' in input ? (input.note ?? null) : existing.note,
          'receiptUri' in input ? (input.receiptUri ?? null) : existing.receiptUri,
          'installmentMonths' in input ? (input.installmentMonths ?? null) : existing.installmentMonths,
          newFundId, now, id, FIXED_USER_ID,
        ],
      );
      await syncLinkedCreditDebt(db, existing.accountId);
      if (newAccountId !== existing.accountId) await syncLinkedCreditDebt(db, newAccountId);
    });
    const updated = await this.getById(id);
    if (!updated) throw new Error('Transaction vanished after update');
    return updated;
  }

  async softDelete(id: string): Promise<void> {
    const existing = await this.getById(id);
    if (!existing) return;
    const db = await getDatabase();
    const now = nowIso();
    await db.withTransactionAsync(async () => {
      await db.runAsync(
        `UPDATE transactions SET deletedAt = ?, updatedAt = ?, isDirty = 1 WHERE id = ? AND userId = ?`,
        [now, now, id, FIXED_USER_ID],
      );
      await db.runAsync(
        `UPDATE transaction_items SET deletedAt = ?, updatedAt = ?, isDirty = 1 WHERE transactionId = ? AND userId = ? AND deletedAt IS NULL`,
        [now, now, id, FIXED_USER_ID],
      );
      if (existing.type === 'Transfer' && existing.toAccountId) {
        // Reverse both legs: give back to source, take back from destination.
        await db.runAsync(
          `UPDATE accounts SET currentBalance = currentBalance + ?, updatedAt = ?, isDirty = 1 WHERE id = ? AND userId = ?`,
          [existing.amount, now, existing.accountId, FIXED_USER_ID],
        );
        await db.runAsync(
          `UPDATE accounts SET currentBalance = currentBalance - ?, updatedAt = ?, isDirty = 1 WHERE id = ? AND userId = ?`,
          [existing.amount, now, existing.toAccountId, FIXED_USER_ID],
        );
        await syncLinkedCreditDebt(db, existing.accountId);
        await syncLinkedCreditDebt(db, existing.toAccountId);
      } else {
        await db.runAsync(
          `UPDATE accounts SET currentBalance = currentBalance + ?, updatedAt = ?, isDirty = 1 WHERE id = ? AND userId = ?`,
          [-delta(existing.type, existing.amount), now, existing.accountId, FIXED_USER_ID],
        );
        // Undoing fund spending refills the fund, so the refund doesn't land in free money.
        if (existing.fundId) await returnToFund(db, existing.fundId, existing.accountId, existing.amount);
        await syncLinkedCreditDebt(db, existing.accountId);
      }
    });
  }
}
