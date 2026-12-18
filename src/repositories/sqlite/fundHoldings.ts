import type * as SQLite from 'expo-sqlite';
import { nowIso } from '../../utils/date';
import { FIXED_USER_ID } from '../../constants/user';

/** Spends a fund's money held in an account. Call inside the write that moves the money, so both land or neither. */
export async function takeFromFund(db: SQLite.SQLiteDatabase, fundId: string, accountId: string, amount: number): Promise<void> {
  const taken = await db.runAsync(
    `UPDATE fund_holdings SET amount = ROUND(amount - ?, 2), updatedAt = ?, isDirty = 1
     WHERE fundId = ? AND accountId = ? AND userId = ? AND deletedAt IS NULL AND ROUND(amount, 2) >= ?
     AND EXISTS (SELECT 1 FROM funds WHERE id = ? AND userId = ? AND deletedAt IS NULL)`,
    [amount, nowIso(), fundId, accountId, FIXED_USER_ID, amount, fundId, FIXED_USER_ID],
  );
  if (taken.changes !== 1) throw new Error('This fund does not hold enough in this account');
}

/** Puts undone or edited spending back in the fund. A deleted fund already released its money, so it gets nothing. */
export async function returnToFund(db: SQLite.SQLiteDatabase, fundId: string, accountId: string, amount: number): Promise<void> {
  await db.runAsync(
    `UPDATE fund_holdings SET amount = ROUND(amount + ?, 2), updatedAt = ?, isDirty = 1
     WHERE fundId = ? AND accountId = ? AND userId = ? AND deletedAt IS NULL
     AND EXISTS (SELECT 1 FROM funds WHERE id = ? AND userId = ? AND deletedAt IS NULL)`,
    [amount, nowIso(), fundId, accountId, FIXED_USER_ID, fundId, FIXED_USER_ID],
  );
}
