// Run: node --experimental-strip-types src/repositories/sqlite/SqliteDebtPaymentRepository.check.mts
// Exercise the real repository SQL against SQLite; replace only the native host and clock/id services.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import ts from 'typescript';

const require = createRequire(import.meta.url);
const sqlite = new DatabaseSync(':memory:');
const userId = 'test-user';
const now = '2026-12-14T00:00:00.000Z';
const db = {
  async getFirstAsync(sql: string, params: any[]) { return sqlite.prepare(sql).get(...params); },
  async runAsync(sql: string, params: any[]) { return sqlite.prepare(sql).run(...params); },
  async withTransactionAsync(body: () => Promise<void>) {
    sqlite.exec('BEGIN');
    try { await body(); sqlite.exec('COMMIT'); }
    catch (error) { sqlite.exec('ROLLBACK'); throw error; }
  },
};
function load(file: string): any {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const exports = {};
  const dependencies: Record<string, any> = {
    '../../db/database': { getDatabase: async () => db },
    '../../utils/id': { newId: randomUUID },
    '../../utils/date': { nowIso: () => now, nextDueDateIso: () => '2027-01-14' },
    '../../constants/user': { FIXED_USER_ID: userId },
    '../../utils/currency': { roundCentavos: (n: number) => Math.round(n * 100) / 100 },
    './SqliteDebtRepository': { computeStatus: (n: number) => n <= 0 ? 'Paid' : 'Open' },
  };
  if (file !== './creditSync.ts') dependencies['./creditSync'] = load('./creditSync.ts');
  if (file === './SqliteDebtPaymentRepository.ts') dependencies['./fundHoldings'] = load('./fundHoldings.ts');
  vm.runInNewContext(compiled, { exports, require: (name: string) => dependencies[name] ?? require(name) });
  return exports;
}
const { SqliteDebtPaymentRepository } = load('./SqliteDebtPaymentRepository.ts');
const repo = new SqliteDebtPaymentRepository();
sqlite.exec(`
  CREATE TABLE accounts (id TEXT PRIMARY KEY, userId TEXT, currentBalance REAL, creditLimit REAL, dueDay INTEGER, updatedAt TEXT, isDirty INTEGER, deletedAt TEXT);
  CREATE TABLE debts (id TEXT PRIMARY KEY, userId TEXT, originalAmount REAL, outstandingBalance REAL, linkedAccountId TEXT, status TEXT, dueDate TEXT, updatedAt TEXT, isDirty INTEGER, deletedAt TEXT);
  CREATE TABLE funds (id TEXT PRIMARY KEY, userId TEXT, deletedAt TEXT);
  CREATE TABLE transactions (id TEXT, userId TEXT, settledAt TEXT, settledPaymentId TEXT, updatedAt TEXT, isDirty INTEGER);
  CREATE TABLE fund_holdings (fundId TEXT, accountId TEXT, userId TEXT, amount REAL, updatedAt TEXT, isDirty INTEGER, deletedAt TEXT);
  CREATE TABLE debt_payments (id TEXT PRIMARY KEY, userId TEXT, debtId TEXT, date TEXT, amount REAL, accountId TEXT, fundId TEXT, createdAt TEXT, updatedAt TEXT, deletedAt TEXT, isDirty INTEGER, syncedAt TEXT);
`);
function reset(linked = false) {
  sqlite.exec('DELETE FROM accounts; DELETE FROM debts; DELETE FROM funds; DELETE FROM fund_holdings; DELETE FROM debt_payments;');
  sqlite.prepare('INSERT INTO accounts VALUES (?, ?, ?, ?, NULL, NULL, 1, NULL)').run('cash', userId, 5000, null);
  sqlite.prepare('INSERT INTO accounts VALUES (?, ?, ?, ?, NULL, NULL, 1, NULL)').run('card', userId, 2000, 10000);
  sqlite.prepare("INSERT INTO debts VALUES ('debt', ?, 8000, 8000, ?, 'Open', NULL, NULL, 1, NULL)").run(userId, linked ? 'card' : null);
  sqlite.prepare("INSERT INTO funds VALUES ('fund', ?, NULL)").run(userId);
  sqlite.prepare("INSERT INTO fund_holdings VALUES ('fund', 'cash', ?, 4200, NULL, 1, NULL)").run(userId);
}
function balances() {
  return {
    account: sqlite.prepare("SELECT currentBalance FROM accounts WHERE id = 'cash'").get()?.currentBalance,
    debt: sqlite.prepare("SELECT outstandingBalance FROM debts WHERE id = 'debt'").get()?.outstandingBalance,
    held: sqlite.prepare('SELECT amount FROM fund_holdings').get()?.amount,
    payments: sqlite.prepare('SELECT COUNT(*) AS n FROM debt_payments').get()?.n,
  };
}
const pay = (amount: number, fundId: string | undefined = 'fund') => repo.create('debt', { accountId: 'cash', date: now, amount, fundId });
reset();
await pay(2000);
assert.deepEqual(balances(), { account: 3000, debt: 6000, held: 2200, payments: 1 });

reset(true);
await pay(4200);
assert.deepEqual(balances(), { account: 800, debt: 3800, held: 0, payments: 1 });
assert.equal(sqlite.prepare("SELECT currentBalance FROM accounts WHERE id = 'card'").get()?.currentBalance, 6200, 'repayment restores available credit');

for (const amount of [0, -1, NaN, Infinity, 4200.01, 5001, 8001]) {
  reset();
  const before = balances();
  await assert.rejects(pay(amount));
  assert.deepEqual(balances(), before, 'invalid payment leaves every balance untouched');
}
reset();
await assert.rejects(pay(100, 'missing'));
assert.deepEqual(balances(), { account: 5000, debt: 8000, held: 4200, payments: 0 });
sqlite.prepare("UPDATE funds SET deletedAt = 'deleted'").run();
await assert.rejects(pay(100));
assert.equal(balances().payments, 0, 'a deleted fund cannot be spent');

reset();
sqlite.exec("CREATE TRIGGER fail_payment BEFORE INSERT ON debt_payments BEGIN SELECT RAISE(ABORT, 'simulated write failure'); END;");
await assert.rejects(pay(2000));
assert.deepEqual(balances(), { account: 5000, debt: 8000, held: 4200, payments: 0 }, 'failed payment rolls back the reservation release');
sqlite.exec('DROP TRIGGER fail_payment');

reset();
const paid = await pay(2000);
await repo.softDelete(paid.id);
assert.deepEqual(balances(), { account: 5000, debt: 8000, held: 4200, payments: 1 }, 'deleting a fund payment refills the fund, not free money');

reset();
await repo.create('debt', { accountId: 'cash', date: now, amount: 100 });
assert.deepEqual(balances(), { account: 4900, debt: 7900, held: 4200, payments: 1 }, 'ordinary payments preserve reserved funds');
sqlite.close();
console.log('SqliteDebtPaymentRepository.check: ok');
