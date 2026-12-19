// Run: node --experimental-strip-types src/repositories/sqlite/SqliteTransactionRepository.check.mts
// Fund-paid expenses: editing or undoing one must move the fund with the account, never the free money.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import vm from 'node:vm';
import ts from 'typescript';

const sqlite = new DatabaseSync(':memory:');
const userId = 'test-user';
const db = {
  async getFirstAsync(sql: string, params: any[]) { return sqlite.prepare(sql).get(...params); },
  async runAsync(sql: string, params: any[]) { return sqlite.prepare(sql).run(...params); },
  async withTransactionAsync(body: () => Promise<void>) {
    sqlite.exec('BEGIN');
    try { await body(); sqlite.exec('COMMIT'); }
    catch (error) { sqlite.exec('ROLLBACK'); throw error; }
  },
};
const shared: Record<string, any> = {
  '../../db/database': { getDatabase: async () => db },
  '../../utils/id': { newId: randomUUID },
  '../../utils/date': { nowIso: () => '2026-12-18T00:00:00.000Z' },
  '../../constants/user': { FIXED_USER_ID: userId },
  '../../utils/currency': { roundCentavos: (n: number) => Math.round(n * 100) / 100, formatPHP: (n: number) => `PHP ${n}` },
  './creditSync': { syncLinkedCreditDebt: async () => {} },
};
function load(file: string): any {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8');
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
  const exports = {};
  vm.runInNewContext(compiled, { exports, require: (name: string) => {
    if (name in shared) return shared[name];
    throw new Error(`Unexpected dependency: ${name}`);
  } });
  return exports;
}
shared['../../utils/accounts'] = load('../../utils/accounts.ts');
shared['./fundHoldings'] = load('./fundHoldings.ts');
const repo = new (load('./SqliteTransactionRepository.ts').SqliteTransactionRepository)();

sqlite.exec(`
  CREATE TABLE accounts (id TEXT PRIMARY KEY, userId TEXT, name TEXT, currentBalance REAL, allowsOverdraft INTEGER, updatedAt TEXT, isDirty INTEGER, deletedAt TEXT);
  CREATE TABLE funds (id TEXT PRIMARY KEY, userId TEXT, deletedAt TEXT);
  CREATE TABLE fund_holdings (fundId TEXT, accountId TEXT, userId TEXT, amount REAL, updatedAt TEXT, isDirty INTEGER, deletedAt TEXT);
  CREATE TABLE transaction_items (transactionId TEXT, userId TEXT, updatedAt TEXT, isDirty INTEGER, deletedAt TEXT);
  CREATE TABLE transactions (id TEXT PRIMARY KEY, userId TEXT, date TEXT, amount REAL, type TEXT, categoryId TEXT, accountId TEXT, toAccountId TEXT,
    note TEXT, receiptUri TEXT, installmentMonths INTEGER, fundId TEXT, settledAt TEXT, createdAt TEXT, updatedAt TEXT, deletedAt TEXT, isDirty INTEGER, syncedAt TEXT);
  INSERT INTO accounts VALUES ('cash', '${userId}', 'Cash', 1000, 0, NULL, 0, NULL), ('bank', '${userId}', 'Bank', 1000, 0, NULL, 0, NULL);
  INSERT INTO funds VALUES ('fund', '${userId}', NULL);
  INSERT INTO fund_holdings VALUES ('fund', 'cash', '${userId}', 300, NULL, 0, NULL);
`);
const state = () => {
  const balance = sqlite.prepare("SELECT currentBalance FROM accounts WHERE id = 'cash'").get()!.currentBalance as number;
  const held = sqlite.prepare("SELECT amount FROM fund_holdings WHERE accountId = 'cash'").get()!.amount as number;
  return { balance, held, free: balance - held };
};
const expense = (amount: number, fundId?: string) => repo.create({ type: 'Expense', date: '2026-12-18', amount, accountId: 'cash', fundId });

const spent = await expense(100, 'fund');
assert.deepEqual(state(), { balance: 900, held: 200, free: 700 }, 'fund spending leaves free money alone');
assert.equal(spent.fundId, 'fund');

await repo.update(spent.id, { amount: 150 });
assert.deepEqual(state(), { balance: 850, held: 150, free: 700 }, 'a bigger edit comes out of the fund too');

await assert.rejects(repo.update(spent.id, { amount: 400 }));
assert.deepEqual(state(), { balance: 850, held: 150, free: 700 }, 'an edit the fund cannot cover changes nothing');

await repo.softDelete(spent.id);
assert.deepEqual(state(), { balance: 1000, held: 300, free: 700 }, 'undo refills the fund, not free money');

await assert.rejects(expense(301, 'fund'));
assert.deepEqual(state(), { balance: 1000, held: 300, free: 700 }, 'overspending a fund is refused whole');

await expense(50);
assert.deepEqual(state(), { balance: 950, held: 300, free: 650 }, 'ordinary expenses use free money only');

const late = await expense(100, 'fund');
sqlite.exec("UPDATE funds SET deletedAt = 'x'; UPDATE fund_holdings SET deletedAt = 'x'");
await repo.softDelete(late.id);
assert.equal(state().balance, 950, 'undo after the fund was deleted still refunds the account');
sqlite.close();
console.log('SqliteTransactionRepository.check: ok');
