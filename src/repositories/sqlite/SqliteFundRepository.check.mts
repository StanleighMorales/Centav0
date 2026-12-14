// Run: node --experimental-strip-types src/repositories/sqlite/SqliteFundRepository.check.mts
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
const dependencies: Record<string, any> = {
  '../../db/database': { getDatabase: async () => db },
  '../../utils/id': { newId: randomUUID },
  '../../utils/date': { nowIso: () => '2026-12-14T00:00:00.000Z' },
  '../../constants/user': { FIXED_USER_ID: userId },
  '../../utils/currency': { roundCentavos: (n: number) => Math.round(n * 100) / 100, formatPHP: (n: number) => `PHP ${n}` },
  '../../utils/accounts': { isSpending: (a: any) => !a.allowsOverdraft && !a.isSavings },
  './SqliteAccountRepository': { SqliteAccountRepository: class {
    async getById(id: string) { return sqlite.prepare('SELECT * FROM accounts WHERE id = ? AND deletedAt IS NULL').get(id); }
  } },
  './SqliteTransactionRepository': { SqliteTransactionRepository: class {} },
};
const source = readFileSync(new URL('./SqliteFundRepository.ts', import.meta.url), 'utf8');
const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
const exports: any = {};
vm.runInNewContext(compiled, { exports, require: (name: string) => {
  if (!(name in dependencies)) throw new Error(`Unexpected native dependency: ${name}`);
  return dependencies[name];
} });
const repo = new exports.SqliteFundRepository();
sqlite.exec(`
  CREATE TABLE accounts (id TEXT PRIMARY KEY, name TEXT, currentBalance REAL, allowsOverdraft INTEGER, isSavings INTEGER, deletedAt TEXT);
  CREATE TABLE funds (id TEXT PRIMARY KEY, userId TEXT, name TEXT, icon TEXT, createdAt TEXT, updatedAt TEXT, deletedAt TEXT, isDirty INTEGER, syncedAt TEXT);
  CREATE TABLE fund_holdings (id TEXT PRIMARY KEY, userId TEXT, fundId TEXT, accountId TEXT, amount REAL, createdAt TEXT, updatedAt TEXT, deletedAt TEXT, isDirty INTEGER, syncedAt TEXT, UNIQUE(fundId, accountId));
`);
function reset() {
  sqlite.exec('DELETE FROM accounts; DELETE FROM funds; DELETE FROM fund_holdings;');
  sqlite.exec("INSERT INTO accounts VALUES ('cash', 'Cash', 10000, 0, 0, NULL), ('bank', 'Bank', 5000, 0, 0, NULL);");
  for (const [id, name] of [['fund', 'Loan'], ['other', 'Rent']]) {
    sqlite.prepare("INSERT INTO funds VALUES (?, ?, ?, 'home', 'old', 'old', NULL, 0, NULL)").run(id, userId, name);
  }
  for (const [fund, account, amount] of [['fund', 'cash', 4200], ['fund', 'bank', 800], ['other', 'cash', 500], ['other', 'bank', 200]]) {
    sqlite.prepare("INSERT INTO fund_holdings VALUES (?, ?, ?, ?, ?, 'old', 'old', NULL, 0, NULL)").run(randomUUID(), userId, fund, account, amount);
  }
}
function snapshot() {
  return {
    funds: sqlite.prepare('SELECT * FROM funds ORDER BY id').all(),
    holdings: sqlite.prepare('SELECT * FROM fund_holdings ORDER BY fundId, accountId').all(),
    accounts: sqlite.prepare('SELECT * FROM accounts ORDER BY id').all(),
  };
}
const held = (account: string) => sqlite.prepare("SELECT amount FROM fund_holdings WHERE fundId = 'fund' AND accountId = ?").get(account)?.amount;
const name = () => sqlite.prepare("SELECT name FROM funds WHERE id = 'fund'").get()?.name;
reset();
const before = snapshot();
await repo.update('fund', { name: '  Repayments  ', holdings: [{ accountId: 'cash', amount: 4000 }, { accountId: 'bank', amount: 1000 }] });
assert.equal(name(), 'Repayments');
assert.equal(held('cash'), 4000);
assert.equal(held('bank'), 1000);
assert.deepEqual(snapshot().accounts, before.accounts, 'editing reservations never changes actual account balances');
assert.deepEqual(snapshot().holdings.filter((h) => h.fundId === 'other'), before.holdings.filter((h) => h.fundId === 'other'), 'other allocations are untouched');

reset();
await repo.update('fund', { name: 'loan', holdings: [{ accountId: 'bank', amount: 4800 }] });
assert.equal(held('cash'), 0, 'omitted reservations are released');
assert.equal(held('bank'), 4800, 'can reserve all money left after other funds');

for (const input of [
  { name: ' ', holdings: [] },
  { name: ' RENT ', holdings: [] },
  { name: 'New', holdings: [{ accountId: 'cash', amount: 9500.01 }] },
  { name: 'New', holdings: [{ accountId: 'cash', amount: 2000 }, { accountId: 'bank', amount: 4800.01 }] },
  { name: 'New', holdings: [{ accountId: 'missing', amount: 100 }] },
  { name: 'New', holdings: [{ accountId: 'cash', amount: -0.001 }] },
  { name: 'New', holdings: [{ accountId: 'cash', amount: NaN }] },
  { name: 'New', holdings: [{ accountId: 'cash', amount: Infinity }] },
  { name: 'New', holdings: [{ accountId: 'cash', amount: 1 }, { accountId: 'cash', amount: 1 }] },
]) {
  reset(); const original = snapshot();
  await assert.rejects(repo.update('fund', input));
  assert.deepEqual(snapshot(), original, 'invalid edits leave the name, every fund, and balances unchanged');
}
reset();
sqlite.exec("UPDATE accounts SET currentBalance = 100 WHERE id = 'cash'");
await repo.update('fund', { name: 'Loan', holdings: [{ accountId: 'cash', amount: 1000 }] });
assert.equal(held('cash'), 1000, 'can reduce an existing reservation after the account was spent down');

reset();
sqlite.exec("UPDATE accounts SET isSavings = 1 WHERE id = 'cash'");
await assert.rejects(repo.update('fund', { name: 'Loan', holdings: [{ accountId: 'cash', amount: 4500 }] }));
await repo.update('fund', { name: 'Loan', holdings: [{ accountId: 'cash', amount: 1000 }] });
assert.equal(held('cash'), 1000, 'a retyped account can still release reserved money');

reset();
sqlite.exec("CREATE TRIGGER fail_edit BEFORE UPDATE ON fund_holdings WHEN NEW.accountId = 'bank' AND NEW.amount = 1500 BEGIN SELECT RAISE(ABORT, 'simulated failure'); END;");
const original = snapshot();
await assert.rejects(repo.update('fund', { name: 'Changed', holdings: [{ accountId: 'cash', amount: 1000 }, { accountId: 'bank', amount: 1500 }] }));
assert.deepEqual(snapshot(), original, 'a later write failure rolls back both rename and all reservation edits');
sqlite.exec('DROP TRIGGER fail_edit');

reset();
sqlite.exec("UPDATE fund_holdings SET deletedAt = 'deleted' WHERE fundId = 'fund' AND accountId = 'bank'");
await repo.update('fund', { name: 'Loan', holdings: [{ accountId: 'bank', amount: 10.129 }] });
assert.equal(held('bank'), 10.13);
assert.equal(sqlite.prepare("SELECT deletedAt FROM fund_holdings WHERE fundId = 'fund' AND accountId = 'bank'").get()?.deletedAt, null);
await repo.update('fund', { name: 'Empty', holdings: [] });
assert.equal(held('bank'), 0, 'all reservations can be cleared');
sqlite.close();
console.log('SqliteFundRepository.check: ok');
