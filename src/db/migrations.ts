import type * as SQLite from 'expo-sqlite';
import { SCHEMA_V1 } from './schema';
import { nowIso, nextDueDateIso } from '../utils/date';
import { newId } from '../utils/id';
import { FIXED_USER_ID } from '../constants/user';

interface Migration {
  name: string;
  up: (db: SQLite.SQLiteDatabase) => Promise<void>;
}

const MIGRATIONS: Migration[] = [
  {
    name: '001_initial_schema',
    up: async (db) => { await db.execAsync(SCHEMA_V1); },
  },
  {
    name: '002_seed_default_categories',
    up: async (db) => {
      const now = nowIso();
      const defaults: Array<{ name: string; type: 'Expense' | 'Income'; icon: string; color: string }> = [
        { name: 'Food',          type: 'Expense', icon: 'coffee',          color: '#ef4444' },
        { name: 'Transport',     type: 'Expense', icon: 'navigation',      color: '#f97316' },
        { name: 'Bills',         type: 'Expense', icon: 'file-text',       color: '#eab308' },
        { name: 'Groceries',     type: 'Expense', icon: 'shopping-bag',    color: '#22c55e' },
        { name: 'Shopping',      type: 'Expense', icon: 'tag',             color: '#06b6d4' },
        { name: 'Entertainment', type: 'Expense', icon: 'film',            color: '#8b5cf6' },
        { name: 'Health',        type: 'Expense', icon: 'heart',           color: '#ec4899' },
        { name: 'Other',         type: 'Expense', icon: 'more-horizontal', color: '#64748b' },
        { name: 'Salary',        type: 'Income',  icon: 'briefcase',       color: '#10b981' },
        { name: 'Gift',          type: 'Income',  icon: 'gift',            color: '#f59e0b' },
        { name: 'Other Income',  type: 'Income',  icon: 'trending-up',     color: '#0ea5e9' },
      ];
      for (const c of defaults) {
        await db.runAsync(
          `INSERT INTO categories (id, userId, name, type, icon, color, createdAt, updatedAt, deletedAt, isDirty, syncedAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 1, NULL)`,
          [newId(), FIXED_USER_ID, c.name, c.type, c.icon, c.color, now, now],
        );
      }
    },
  },
  {
    name: '003_seed_default_account',
    up: async (db) => {
      const now = nowIso();
      await db.runAsync(
        `INSERT INTO accounts (id, userId, name, type, initialBalance, currentBalance, createdAt, updatedAt, deletedAt, isDirty, syncedAt)
         VALUES (?, ?, 'Cash', 'Cash', 0, 0, ?, ?, NULL, 1, NULL)`,
        [newId(), FIXED_USER_ID, now, now],
      );
    },
  },
  {
    name: '004_settings_table',
    up: async (db) => {
      await db.execAsync(
        `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);`,
      );
    },
  },
  {
    name: '005_transaction_receipt',
    up: async (db) => {
      await db.execAsync(`ALTER TABLE transactions ADD COLUMN receiptUri TEXT;`);
    },
  },
  {
    name: '006_installments_and_credit_cards',
    up: async (db) => {
      await db.execAsync(`
        ALTER TABLE debts ADD COLUMN isInstallment INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE debts ADD COLUMN monthlyPayment REAL;
        ALTER TABLE debts ADD COLUMN installmentFee REAL;
      `);
      // Rebuild accounts to widen the type CHECK for 'CreditCard' and add
      // credit card bill/due days. Runs with foreign_keys OFF (see database.ts):
      // references to `accounts` resolve by name after the rename.
      await db.execAsync(`
        CREATE TABLE accounts_new (
          id              TEXT PRIMARY KEY NOT NULL,
          userId          TEXT NOT NULL,
          name            TEXT NOT NULL,
          type            TEXT NOT NULL CHECK (type IN ('Cash','Bank','EWallet','CreditCard','Other')),
          initialBalance  REAL NOT NULL DEFAULT 0,
          currentBalance  REAL NOT NULL DEFAULT 0,
          billDay         INTEGER,
          dueDay          INTEGER,
          createdAt       TEXT NOT NULL,
          updatedAt       TEXT NOT NULL,
          deletedAt       TEXT,
          isDirty         INTEGER NOT NULL DEFAULT 1,
          syncedAt        TEXT
        );
        INSERT INTO accounts_new (id, userId, name, type, initialBalance, currentBalance, createdAt, updatedAt, deletedAt, isDirty, syncedAt)
          SELECT id, userId, name, type, initialBalance, currentBalance, createdAt, updatedAt, deletedAt, isDirty, syncedAt FROM accounts;
        DROP TABLE accounts;
        ALTER TABLE accounts_new RENAME TO accounts;
      `);
    },
  },
  {
    name: '007_transfers',
    up: async (db) => {
      // Rebuild transactions to: widen type CHECK to include 'Transfer',
      // make categoryId nullable (transfers have no category), and add
      // toAccountId (destination account, Transfer rows only).
      // Runs with foreign_keys OFF, same as migration 006.
      await db.execAsync(`
        CREATE TABLE transactions_new (
          id           TEXT PRIMARY KEY NOT NULL,
          userId       TEXT NOT NULL,
          date         TEXT NOT NULL,
          amount       REAL NOT NULL,
          type         TEXT NOT NULL CHECK (type IN ('Expense','Income','Transfer')),
          categoryId   TEXT,
          accountId    TEXT NOT NULL,
          toAccountId  TEXT,
          note         TEXT,
          receiptUri   TEXT,
          createdAt    TEXT NOT NULL,
          updatedAt    TEXT NOT NULL,
          deletedAt    TEXT,
          isDirty      INTEGER NOT NULL DEFAULT 1,
          syncedAt     TEXT,
          FOREIGN KEY (categoryId)  REFERENCES categories(id),
          FOREIGN KEY (accountId)   REFERENCES accounts(id),
          FOREIGN KEY (toAccountId) REFERENCES accounts(id)
        );
        INSERT INTO transactions_new (id, userId, date, amount, type, categoryId, accountId, toAccountId, note, receiptUri, createdAt, updatedAt, deletedAt, isDirty, syncedAt)
          SELECT id, userId, date, amount, type, categoryId, accountId, NULL, note, receiptUri, createdAt, updatedAt, deletedAt, isDirty, syncedAt FROM transactions;
        DROP TABLE transactions;
        ALTER TABLE transactions_new RENAME TO transactions;

        CREATE INDEX IF NOT EXISTS idx_tx_date        ON transactions(date);
        CREATE INDEX IF NOT EXISTS idx_tx_category    ON transactions(categoryId);
        CREATE INDEX IF NOT EXISTS idx_tx_account     ON transactions(accountId);
        CREATE INDEX IF NOT EXISTS idx_tx_to_account  ON transactions(toAccountId);
        CREATE INDEX IF NOT EXISTS idx_tx_not_deleted ON transactions(deletedAt) WHERE deletedAt IS NULL;
      `);
    },
  },
  {
    name: '008_lending',
    up: async (db) => {
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS lending_people (
          id          TEXT PRIMARY KEY NOT NULL,
          userId      TEXT NOT NULL,
          name        TEXT NOT NULL,
          createdAt   TEXT NOT NULL,
          updatedAt   TEXT NOT NULL,
          deletedAt   TEXT,
          isDirty     INTEGER NOT NULL DEFAULT 1,
          syncedAt    TEXT
        );

        CREATE TABLE IF NOT EXISTS lendings (
          id                  TEXT PRIMARY KEY NOT NULL,
          userId              TEXT NOT NULL,
          personId            TEXT NOT NULL,
          amount              REAL NOT NULL,
          outstandingBalance  REAL NOT NULL,
          accountId           TEXT NOT NULL,
          date                TEXT NOT NULL,
          note                TEXT,
          status              TEXT NOT NULL CHECK (status IN ('Active','Paid')),
          createdAt           TEXT NOT NULL,
          updatedAt           TEXT NOT NULL,
          deletedAt           TEXT,
          isDirty             INTEGER NOT NULL DEFAULT 1,
          syncedAt            TEXT,
          FOREIGN KEY (personId)  REFERENCES lending_people(id),
          FOREIGN KEY (accountId) REFERENCES accounts(id)
        );
        CREATE INDEX IF NOT EXISTS idx_lending_person ON lendings(personId);

        CREATE TABLE IF NOT EXISTS lending_payments (
          id           TEXT PRIMARY KEY NOT NULL,
          userId       TEXT NOT NULL,
          lendingId    TEXT NOT NULL,
          date         TEXT NOT NULL,
          amount       REAL NOT NULL,
          accountId    TEXT NOT NULL,
          createdAt    TEXT NOT NULL,
          updatedAt    TEXT NOT NULL,
          deletedAt    TEXT,
          isDirty      INTEGER NOT NULL DEFAULT 1,
          syncedAt     TEXT,
          FOREIGN KEY (lendingId) REFERENCES lendings(id),
          FOREIGN KEY (accountId) REFERENCES accounts(id)
        );
        CREATE INDEX IF NOT EXISTS idx_lp_lending ON lending_payments(lendingId);
        CREATE INDEX IF NOT EXISTS idx_lp_date    ON lending_payments(date);
      `);
    },
  },
  {
    name: '009_debt_type',
    up: async (db) => {
      await db.execAsync(`
        ALTER TABLE debts ADD COLUMN debtType TEXT NOT NULL DEFAULT 'Custom';
        ALTER TABLE debts ADD COLUMN disbursementAccountId TEXT;
      `);
    },
  },
  {
    name: '010_account_types',
    up: async (db) => {
      const now = nowIso();
      await db.execAsync(`
        CREATE TABLE IF NOT EXISTS account_types (
          id              TEXT PRIMARY KEY NOT NULL,
          userId          TEXT NOT NULL,
          name            TEXT NOT NULL,
          allowsOverdraft INTEGER NOT NULL DEFAULT 0,
          createdAt       TEXT NOT NULL,
          updatedAt       TEXT NOT NULL,
          deletedAt       TEXT,
          isDirty         INTEGER NOT NULL DEFAULT 1,
          syncedAt        TEXT
        );
      `);
      const seeds: Array<{ legacyType: string; name: string; allowsOverdraft: boolean }> = [
        { legacyType: 'Cash', name: 'Cash', allowsOverdraft: false },
        { legacyType: 'Bank', name: 'Bank', allowsOverdraft: false },
        { legacyType: 'EWallet', name: 'E-Wallet', allowsOverdraft: false },
        { legacyType: 'CreditCard', name: 'Credit Card', allowsOverdraft: true },
        { legacyType: 'Other', name: 'Other', allowsOverdraft: false },
      ];
      const idByLegacyType: Record<string, string> = {};
      for (const s of seeds) {
        const id = newId();
        idByLegacyType[s.legacyType] = id;
        await db.runAsync(
          `INSERT INTO account_types (id, userId, name, allowsOverdraft, createdAt, updatedAt, deletedAt, isDirty, syncedAt)
           VALUES (?, ?, ?, ?, ?, ?, NULL, 1, NULL)`,
          [id, FIXED_USER_ID, s.name, s.allowsOverdraft ? 1 : 0, now, now],
        );
      }
      // Rebuild accounts to replace the fixed `type` CHECK with a FK to
      // account_types, denormalizing allowsOverdraft for the many raw-SQL
      // call sites that branch on it without joining.
      await db.execAsync(`
        CREATE TABLE accounts_new (
          id              TEXT PRIMARY KEY NOT NULL,
          userId          TEXT NOT NULL,
          name            TEXT NOT NULL,
          accountTypeId   TEXT NOT NULL REFERENCES account_types(id),
          allowsOverdraft INTEGER NOT NULL DEFAULT 0,
          initialBalance  REAL NOT NULL DEFAULT 0,
          currentBalance  REAL NOT NULL DEFAULT 0,
          billDay         INTEGER,
          dueDay          INTEGER,
          createdAt       TEXT NOT NULL,
          updatedAt       TEXT NOT NULL,
          deletedAt       TEXT,
          isDirty         INTEGER NOT NULL DEFAULT 1,
          syncedAt        TEXT
        );
      `);
      await db.runAsync(
        `INSERT INTO accounts_new (id, userId, name, accountTypeId, allowsOverdraft, initialBalance, currentBalance, billDay, dueDay, createdAt, updatedAt, deletedAt, isDirty, syncedAt)
         SELECT id, userId, name,
           CASE type
             WHEN 'Cash' THEN ? WHEN 'Bank' THEN ? WHEN 'EWallet' THEN ? WHEN 'CreditCard' THEN ? ELSE ?
           END,
           CASE WHEN type = 'CreditCard' THEN 1 ELSE 0 END,
           initialBalance, currentBalance, billDay, dueDay, createdAt, updatedAt, deletedAt, isDirty, syncedAt
         FROM accounts`,
        [
          idByLegacyType.Cash, idByLegacyType.Bank, idByLegacyType.EWallet,
          idByLegacyType.CreditCard, idByLegacyType.Other,
        ],
      );
      await db.execAsync(`
        DROP TABLE accounts;
        ALTER TABLE accounts_new RENAME TO accounts;
      `);
    },
  },
  {
    name: '011_credit_card_linked_debt',
    up: async (db) => {
      await db.execAsync(`
        ALTER TABLE debts ADD COLUMN linkedAccountId TEXT;
        ALTER TABLE debts ADD COLUMN disbursementTransactionId TEXT;
      `);
      const now = nowIso();
      const overdraftAccounts = await db.getAllAsync<any>(
        `SELECT id, name, currentBalance, dueDay FROM accounts WHERE userId = ? AND allowsOverdraft = 1 AND deletedAt IS NULL`,
        [FIXED_USER_ID],
      );
      for (const account of overdraftAccounts) {
        const owed = Math.max(0, -account.currentBalance);
        const dueDate = account.dueDay != null ? nextDueDateIso(account.dueDay) : null;
        const status = owed <= 0 ? 'Open' : (dueDate && dueDate < now ? 'Overdue' : 'Open');
        await db.runAsync(
          `INSERT INTO debts (id, userId, creditor, originalAmount, outstandingBalance, dueDate, status, debtType, disbursementAccountId, linkedAccountId, interestRate, note, isInstallment, monthlyPayment, installmentFee, createdAt, updatedAt, deletedAt, isDirty, syncedAt)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'Credit', NULL, ?, NULL, NULL, 0, NULL, NULL, ?, ?, NULL, 1, NULL)`,
          [newId(), FIXED_USER_ID, account.name, owed, owed, dueDate, status, account.id, now, now],
        );
      }
    },
  },
  {
    name: '012_credit_limit',
    up: async (db) => {
      await db.execAsync(`ALTER TABLE accounts ADD COLUMN creditLimit REAL;`);
    },
  },
  {
    name: '013_credit_charge_settlement',
    up: async (db) => {
      // Per-charge settlement for Credit Card accounts: which individual charge
      // a payment cleared. Null = still owed. No backfill — existing charges
      // read as unsettled, which correctly matches each card's current balance.
      await db.execAsync(`
        ALTER TABLE transactions ADD COLUMN settledAt TEXT;
        ALTER TABLE transactions ADD COLUMN settledPaymentId TEXT;
      `);
    },
  },
  {
    name: '014_savings_account_types',
    up: async (db) => {
      await db.execAsync(`ALTER TABLE account_types ADD COLUMN isSavings INTEGER NOT NULL DEFAULT 0;`);
      const now = nowIso();
      await db.runAsync(
        `INSERT INTO account_types (id, userId, name, allowsOverdraft, isSavings, createdAt, updatedAt, deletedAt, isDirty, syncedAt)
         VALUES (?, ?, 'Savings', 0, 1, ?, ?, NULL, 1, NULL)`,
        [newId(), FIXED_USER_ID, now, now],
      );
    },
  },
  {
    name: '015_installment_schedule',
    up: async (db) => {
      await db.execAsync(`
        ALTER TABLE debts ADD COLUMN termMonths INTEGER;
        ALTER TABLE debts ADD COLUMN monthlyInterest REAL;
      `);
    },
  },
  {
    name: '016_recurring_transactions',
    up: async (db) => {
      await db.execAsync(`
        CREATE TABLE recurring_transactions (
          id TEXT PRIMARY KEY, userId TEXT NOT NULL,
          amount REAL NOT NULL, type TEXT NOT NULL,
          categoryId TEXT, accountId TEXT NOT NULL, note TEXT,
          frequency TEXT NOT NULL,
          dayOfMonth INTEGER, semiMonthDays TEXT, dayOfWeek INTEGER,
          startDate TEXT NOT NULL, endDate TEXT, lastMaterializedDate TEXT,
          createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, deletedAt TEXT,
          isDirty INTEGER NOT NULL DEFAULT 1, syncedAt TEXT
        );
      `);
    },
  },
  {
    name: '017_investments',
    up: async (db) => {
      // amountPaid 0 = a stake that cost nothing. ROI % is never stored; it is derived from updates.
      await db.execAsync(`
        CREATE TABLE investments (
          id TEXT PRIMARY KEY, userId TEXT NOT NULL,
          name TEXT NOT NULL, amountPaid REAL NOT NULL DEFAULT 0,
          stakePct REAL, expectedReturnPct REAL,
          startDate TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'Active', note TEXT,
          createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, deletedAt TEXT,
          isDirty INTEGER NOT NULL DEFAULT 1, syncedAt TEXT
        );
        CREATE TABLE investment_updates (
          id TEXT PRIMARY KEY, userId TEXT NOT NULL, investmentId TEXT NOT NULL,
          date TEXT NOT NULL, amount REAL NOT NULL DEFAULT 0, stakePct REAL, note TEXT,
          createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, deletedAt TEXT,
          isDirty INTEGER NOT NULL DEFAULT 1, syncedAt TEXT,
          FOREIGN KEY (investmentId) REFERENCES investments(id)
        );
        CREATE INDEX idx_inv_upd_inv ON investment_updates(investmentId);
        CREATE TABLE investment_documents (
          id TEXT PRIMARY KEY, userId TEXT NOT NULL, investmentId TEXT NOT NULL,
          name TEXT NOT NULL, uri TEXT NOT NULL, size INTEGER,
          createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, deletedAt TEXT,
          isDirty INTEGER NOT NULL DEFAULT 1, syncedAt TEXT,
          FOREIGN KEY (investmentId) REFERENCES investments(id)
        );
        CREATE INDEX idx_inv_doc_inv ON investment_documents(investmentId);
      `);
    },
  },
  {
    name: '018_transaction_items',
    up: async (db) => {
      // Receipt line items. Their sum is not forced to equal the transaction total (tax, discounts).
      await db.execAsync(`
        CREATE TABLE transaction_items (
          id TEXT PRIMARY KEY, userId TEXT NOT NULL, transactionId TEXT NOT NULL,
          name TEXT NOT NULL, qty REAL NOT NULL DEFAULT 1, price REAL NOT NULL DEFAULT 0,
          createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, deletedAt TEXT,
          isDirty INTEGER NOT NULL DEFAULT 1, syncedAt TEXT,
          FOREIGN KEY (transactionId) REFERENCES transactions(id)
        );
        CREATE INDEX idx_tx_items_tx ON transaction_items(transactionId);
      `);
    },
  },
  {
    name: '019_credit_statements',
    up: async (db) => {
      // Credit lines bill monthly: a purchase can be split over months, and whatever is owed beyond
      // recorded purchases (the "earlier balance") gets its own months-left and first bill.
      await db.execAsync(`
        ALTER TABLE transactions ADD COLUMN installmentMonths INTEGER;
        ALTER TABLE accounts ADD COLUMN billDayNextStatement INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE accounts ADD COLUMN earlierBalanceMonths INTEGER;
        ALTER TABLE accounts ADD COLUMN earlierBalanceFirstBill TEXT;
      `);
    },
  },
  {
    name: '020_loan_total_repayable',
    up: async (db) => {
      // Set only for loans added with flat-rate terms; older loans keep counting paid months from the principal.
      await db.execAsync(`ALTER TABLE debts ADD COLUMN totalRepayable REAL;`);
    },
  },
  {
    name: '021_payment_without_account',
    up: async (db) => {
      // A payment made before the debt was tracked came from no account here, so accountId can be NULL.
      await db.execAsync(`
        CREATE TABLE debt_payments_new (
          id           TEXT PRIMARY KEY NOT NULL,
          userId       TEXT NOT NULL,
          debtId       TEXT NOT NULL,
          date         TEXT NOT NULL,
          amount       REAL NOT NULL,
          accountId    TEXT,
          createdAt    TEXT NOT NULL,
          updatedAt    TEXT NOT NULL,
          deletedAt    TEXT,
          isDirty      INTEGER NOT NULL DEFAULT 1,
          syncedAt     TEXT,
          FOREIGN KEY (debtId)    REFERENCES debts(id),
          FOREIGN KEY (accountId) REFERENCES accounts(id)
        );
        INSERT INTO debt_payments_new (id, userId, debtId, date, amount, accountId, createdAt, updatedAt, deletedAt, isDirty, syncedAt)
          SELECT id, userId, debtId, date, amount, accountId, createdAt, updatedAt, deletedAt, isDirty, syncedAt FROM debt_payments;
        DROP TABLE debt_payments;
        ALTER TABLE debt_payments_new RENAME TO debt_payments;
        CREATE INDEX idx_dp_debt ON debt_payments(debtId);
        CREATE INDEX idx_dp_date ON debt_payments(date);
      `);
    },
  },
  {
    name: '022_funds',
    up: async (db) => {
      // A fund names money set aside; fund_holdings says which account holds how much of it.
      // The money never leaves the account, so balances are untouched.
      await db.execAsync(`
        CREATE TABLE funds (
          id TEXT PRIMARY KEY NOT NULL, userId TEXT NOT NULL,
          name TEXT NOT NULL, icon TEXT NOT NULL,
          createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, deletedAt TEXT,
          isDirty INTEGER NOT NULL DEFAULT 1, syncedAt TEXT
        );
        CREATE TABLE fund_holdings (
          id TEXT PRIMARY KEY NOT NULL, userId TEXT NOT NULL,
          fundId TEXT NOT NULL, accountId TEXT NOT NULL, amount REAL NOT NULL DEFAULT 0,
          createdAt TEXT NOT NULL, updatedAt TEXT NOT NULL, deletedAt TEXT,
          isDirty INTEGER NOT NULL DEFAULT 1, syncedAt TEXT,
          UNIQUE (fundId, accountId),
          FOREIGN KEY (fundId)    REFERENCES funds(id),
          FOREIGN KEY (accountId) REFERENCES accounts(id)
        );
      `);
    },
  },
  {
    name: '023_fund_activity',
    up: async (db) => {
      // Which fund paid: lets a fund list its activity, and lets undo/edit put the money back in the fund.
      await db.execAsync(`
        ALTER TABLE transactions ADD COLUMN fundId TEXT;
        ALTER TABLE debt_payments ADD COLUMN fundId TEXT;
      `);
    },
  },
];

/** Highest migration this app build knows how to run — stamped into backup filenames. */
export const SCHEMA_VERSION = MIGRATIONS.length;

export async function runMigrations(db: SQLite.SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    CREATE TABLE IF NOT EXISTS _migrations (
      id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, appliedAt TEXT NOT NULL
    );
  `);
  const applied = await db.getAllAsync<{ name: string }>(`SELECT name FROM _migrations`);
  const appliedNames = new Set(applied.map((r) => r.name));
  for (const m of MIGRATIONS) {
    if (appliedNames.has(m.name)) continue;
    await db.withTransactionAsync(async () => {
      await m.up(db);
      await db.runAsync(`INSERT INTO _migrations (name, appliedAt) VALUES (?, ?)`, [m.name, nowIso()]);
    });
  }
}
