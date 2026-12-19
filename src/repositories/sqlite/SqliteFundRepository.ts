import { getDatabase } from '../../db/database';
import { newId } from '../../utils/id';
import { nowIso } from '../../utils/date';
import { roundCentavos, formatPHP } from '../../utils/currency';
import { isSpending } from '../../utils/accounts';
import { FIXED_USER_ID } from '../../constants/user';
import { SqliteAccountRepository } from './SqliteAccountRepository';
import { SqliteTransactionRepository } from './SqliteTransactionRepository';
import type { Fund, FundActivity, FundHolding } from '../../domain/types';

const accounts = new SqliteAccountRepository();
const transactions = new SqliteTransactionRepository();

export class SqliteFundRepository {
  async list(): Promise<Fund[]> {
    const db = await getDatabase();
    const funds = await db.getAllAsync<any>(
      `SELECT * FROM funds WHERE userId = ? AND deletedAt IS NULL ORDER BY createdAt ASC`,
      [FIXED_USER_ID],
    );
    // Holdings on a deleted account no longer count: that money is gone with the account.
    const holdings = await db.getAllAsync<any>(
      `SELECT h.fundId, h.accountId, h.amount FROM fund_holdings h
       JOIN accounts a ON a.id = h.accountId AND a.deletedAt IS NULL
       WHERE h.userId = ? AND h.deletedAt IS NULL AND h.amount > 0
       ORDER BY h.createdAt ASC`,
      [FIXED_USER_ID],
    );
    return funds.map((row) => ({
      id: row.id, userId: row.userId, name: row.name, icon: row.icon,
      holdings: holdings.filter((h) => h.fundId === row.id).map((h) => ({ accountId: h.accountId, amount: h.amount })),
      createdAt: row.createdAt, updatedAt: row.updatedAt, deletedAt: row.deletedAt ?? null,
      isDirty: row.isDirty === 1, syncedAt: row.syncedAt ?? null,
    }));
  }

  /** Returns the new fund's id, or an existing fund's id when one already has this name (any letter case). */
  async create(name: string, icon: string): Promise<string> {
    const db = await getDatabase();
    const existing = await db.getFirstAsync<{ id: string }>(
      `SELECT id FROM funds WHERE userId = ? AND deletedAt IS NULL AND LOWER(TRIM(name)) = LOWER(TRIM(?))`,
      [FIXED_USER_ID, name],
    );
    if (existing) return existing.id;
    const id = newId();
    const now = nowIso();
    await db.runAsync(
      `INSERT INTO funds (id, userId, name, icon, createdAt, updatedAt, deletedAt, isDirty, syncedAt)
       VALUES (?, ?, ?, ?, ?, ?, NULL, 1, NULL)`,
      [id, FIXED_USER_ID, name, icon, now, now],
    );
    return id;
  }

  /** Replaces reservations without moving money or recording an expense. */
  async update(fundId: string, input: { name: string; holdings: FundHolding[] }): Promise<void> {
    const name = input.name.trim();
    if (!name) throw new Error('Give the fund a name');
    if (input.holdings.some((h) => !Number.isFinite(h.amount) || h.amount < 0)) throw new Error('Reserved amounts must be zero or more');
    const holdings = input.holdings.map((h) => ({ ...h, amount: roundCentavos(h.amount) }));
    if (new Set(holdings.map((h) => h.accountId)).size !== holdings.length) throw new Error('Select each account only once');
    const db = await getDatabase();
    const now = nowIso();
    await db.withTransactionAsync(async () => {
      const fund = await db.getFirstAsync<{ id: string }>(
        `SELECT id FROM funds WHERE id = ? AND userId = ? AND deletedAt IS NULL`, [fundId, FIXED_USER_ID],
      );
      if (!fund) throw new Error('Fund not found');
      const duplicate = await db.getFirstAsync<{ id: string }>(
        `SELECT id FROM funds WHERE userId = ? AND id != ? AND deletedAt IS NULL AND LOWER(TRIM(name)) = LOWER(?)`,
        [FIXED_USER_ID, fundId, name],
      );
      if (duplicate) throw new Error('Another fund already has this name');
      for (const holding of holdings) {
        if (holding.amount === 0) continue;
        const account = await accounts.getById(holding.accountId);
        if (!account) throw new Error('Account not found');
        const reserved = await db.getFirstAsync<{ own: number; other: number }>(
          `SELECT COALESCE(SUM(CASE WHEN h.fundId = ? THEN h.amount ELSE 0 END), 0) AS own,
                  COALESCE(SUM(CASE WHEN h.fundId != ? THEN h.amount ELSE 0 END), 0) AS other
           FROM fund_holdings h JOIN funds f ON f.id = h.fundId AND f.deletedAt IS NULL
           WHERE h.accountId = ? AND h.userId = ? AND h.deletedAt IS NULL`,
          [fundId, fundId, holding.accountId, FIXED_USER_ID],
        );
        // An existing reservation can always be reduced, even if the account was later spent down or retyped.
        if (holding.amount > (reserved?.own ?? 0)) {
          if (!isSpending(account)) throw new Error('Only spending accounts can be allocated');
          const available = Math.max(0, roundCentavos(account.currentBalance - (reserved?.other ?? 0)));
          if (holding.amount > available) throw new Error(`Only ${formatPHP(available)} of ${account.name} can be reserved for this fund`);
        }
      }
      await db.runAsync(`UPDATE funds SET name = ?, updatedAt = ?, isDirty = 1 WHERE id = ? AND userId = ?`, [name, now, fundId, FIXED_USER_ID]);
      await db.runAsync(`UPDATE fund_holdings SET amount = 0, updatedAt = ?, isDirty = 1 WHERE fundId = ? AND userId = ? AND deletedAt IS NULL`, [now, fundId, FIXED_USER_ID]);
      for (const holding of holdings.filter((h) => h.amount > 0)) {
        await db.runAsync(
          `INSERT INTO fund_holdings (id, userId, fundId, accountId, amount, createdAt, updatedAt, deletedAt, isDirty, syncedAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 1, NULL)
           ON CONFLICT (fundId, accountId) DO UPDATE SET amount = excluded.amount, updatedAt = excluded.updatedAt, deletedAt = NULL, isDirty = 1`,
          [newId(), FIXED_USER_ID, fundId, holding.accountId, holding.amount, now, now],
        );
      }
    });
  }

  /** Sets aside part of an account's free money. The account balance doesn't change. */
  async allocate(fundId: string, accountId: string, rawAmount: number): Promise<void> {
    const amount = roundCentavos(rawAmount);
    if (amount <= 0) throw new Error('Enter an amount');
    const account = await accounts.getById(accountId);
    if (!account) throw new Error('Account not found');
    if (!isSpending(account)) throw new Error('Only spending accounts can be allocated');
    const db = await getDatabase();
    const row = await db.getFirstAsync<{ total: number }>(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM fund_holdings
       JOIN funds f ON f.id = fund_holdings.fundId AND f.deletedAt IS NULL
       WHERE fund_holdings.accountId = ? AND fund_holdings.deletedAt IS NULL`,
      [accountId],
    );
    const free = roundCentavos(account.currentBalance - (row?.total ?? 0));
    if (amount > free) throw new Error(`Only ${formatPHP(Math.max(0, free))} of ${account.name} is free`);
    const now = nowIso();
    await db.runAsync(
      `INSERT INTO fund_holdings (id, userId, fundId, accountId, amount, createdAt, updatedAt, deletedAt, isDirty, syncedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, 1, NULL)
       ON CONFLICT (fundId, accountId) DO UPDATE SET amount = amount + excluded.amount, updatedAt = excluded.updatedAt, isDirty = 1`,
      [newId(), FIXED_USER_ID, fundId, accountId, amount, now, now],
    );
  }

  /** Records an expense from the account, paid out of what this fund holds there. */
  async spend(fundId: string, input: { accountId: string; amount: number; categoryId: string; note: string }): Promise<void> {
    const amount = roundCentavos(input.amount);
    if (amount <= 0) throw new Error('Enter an amount');
    const db = await getDatabase();
    const holding = await db.getFirstAsync<{ amount: number }>(
      `SELECT amount FROM fund_holdings WHERE fundId = ? AND accountId = ? AND deletedAt IS NULL`,
      [fundId, input.accountId],
    );
    if (!holding || amount > roundCentavos(holding.amount)) {
      throw new Error(`Only ${formatPHP(holding?.amount ?? 0)} left in this fund here`);
    }
    // The expense and the fund deduction are one write, and the expense remembers its fund.
    await transactions.create({ type: 'Expense', date: nowIso(), amount, accountId: input.accountId, categoryId: input.categoryId, note: input.note, fundId });
  }

  /** Expenses and debt repayments paid out of this fund, newest first. */
  async activity(fundId: string): Promise<FundActivity[]> {
    const db = await getDatabase();
    return db.getAllAsync<FundActivity>(
      `SELECT t.id, 'expense' AS kind, t.date, t.amount, t.accountId, COALESCE(NULLIF(t.note, ''), c.name, 'Expense') AS label
       FROM transactions t LEFT JOIN categories c ON c.id = t.categoryId
       WHERE t.fundId = ? AND t.userId = ? AND t.deletedAt IS NULL
       UNION ALL
       SELECT p.id, 'repayment' AS kind, p.date, p.amount, p.accountId, d.creditor AS label
       FROM debt_payments p JOIN debts d ON d.id = p.debtId
       WHERE p.fundId = ? AND p.userId = ? AND p.deletedAt IS NULL
       ORDER BY date DESC`,
      [fundId, FIXED_USER_ID, fundId, FIXED_USER_ID],
    );
  }

  /** Takes money out of a fund's holding after it was paid out some other way (e.g. a debt payment). */
  async release(fundId: string, accountId: string, rawAmount: number): Promise<void> {
    const db = await getDatabase();
    await db.runAsync(
      `UPDATE fund_holdings SET amount = MAX(0, ROUND(amount - ?, 2)), updatedAt = ?, isDirty = 1 WHERE fundId = ? AND accountId = ?`,
      [roundCentavos(rawAmount), nowIso(), fundId, accountId],
    );
  }

  /** Deleting a fund releases its money back to free. */
  async softDelete(fundId: string): Promise<void> {
    const db = await getDatabase();
    const now = nowIso();
    await db.withTransactionAsync(async () => {
      await db.runAsync(`UPDATE funds SET deletedAt = ?, updatedAt = ?, isDirty = 1 WHERE id = ? AND userId = ?`, [now, now, fundId, FIXED_USER_ID]);
      await db.runAsync(`UPDATE fund_holdings SET deletedAt = ?, updatedAt = ?, isDirty = 1 WHERE fundId = ?`, [now, now, fundId]);
    });
  }
}
