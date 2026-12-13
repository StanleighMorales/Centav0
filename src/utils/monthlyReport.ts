import type { DebtPayment, Transaction } from '../domain/types';

// ponytail: same fixed UTC+8 shift as date.ts, kept local so the node self-check
// can load this file without resolving extensionless imports.
function manila(iso: string): { y: number; m: number; d: number } {
  const t = new Date(new Date(iso).getTime() + 8 * 60 * 60 * 1000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate() };
}

export type ReportKind = 'Expense' | 'Income';

export type ReportEntry = {
  id: string;
  date: string;
  amount: number;
  kind: ReportKind;
  /** Category id, or DEBT_PAYMENTS / null (uncategorized). */
  categoryId: string | null;
  note: string | null;
};

export const DEBT_PAYMENTS = 'debt-payments';

const round = (n: number) => Math.round(n * 100) / 100;

/** Income and expense entries the reports count: transfers left out, debt payments counted as spending. */
export function reportEntries(transactions: Transaction[], debtPayments: DebtPayment[]): ReportEntry[] {
  const entries: ReportEntry[] = [];
  for (const tx of transactions) {
    if (tx.type === 'Transfer') continue;
    entries.push({ id: tx.id, date: tx.date, amount: tx.amount, kind: tx.type, categoryId: tx.categoryId, note: tx.note });
  }
  // Payments from before tracking are history, not spending in this period.
  for (const p of debtPayments) {
    if (p.accountId === null) continue;
    entries.push({ id: p.id, date: p.date, amount: p.amount, kind: 'Expense', categoryId: DEBT_PAYMENTS, note: null });
  }
  return entries;
}

export type MonthSummary = { month: number; total: number; count: number };

/** Total and count for each of the 12 Manila months of `year`, January first. */
export function monthlyTotals(entries: ReportEntry[], kind: ReportKind, year: number): MonthSummary[] {
  const months = Array.from({ length: 12 }, (_, month) => ({ month, total: 0, count: 0 }));
  for (const e of entries) {
    if (e.kind !== kind) continue;
    const { y, m } = manila(e.date);
    if (y !== year) continue;
    months[m].total = round(months[m].total + e.amount);
    months[m].count += 1;
  }
  return months;
}

/** Percent change from `prev` to `curr`; null when there is nothing to compare against. */
export function percentChange(curr: number, prev: number): number | null {
  if (prev === 0) return null;
  return ((curr - prev) / prev) * 100;
}

export type CategoryTotal = { categoryId: string | null; total: number; percent: number };

/** Totals per category, largest first. */
export function categoryTotals(entries: ReportEntry[]): CategoryTotal[] {
  const totals = new Map<string | null, number>();
  for (const e of entries) totals.set(e.categoryId, round((totals.get(e.categoryId) ?? 0) + e.amount));
  const sum = entries.reduce((s, e) => s + e.amount, 0);
  return [...totals]
    .map(([categoryId, total]) => ({ categoryId, total, percent: sum > 0 ? (total / sum) * 100 : 0 }))
    .sort((a, b) => b.total - a.total);
}

/** Totals for days 1-7, 8-14, 15-21, 22-28 and 29 onward (the last only when the month has those days). */
export function weeklyTotals(entries: ReportEntry[], daysInMonth: number): { label: string; total: number }[] {
  const weeks = [0, 0, 0, 0, 0];
  for (const e of entries) {
    const i = Math.min(4, Math.floor((manila(e.date).d - 1) / 7));
    weeks[i] = round(weeks[i] + e.amount);
  }
  const labels = ['1–7', '8–14', '15–21', '22–28', `29–${daysInMonth}`];
  return labels.map((label, i) => ({ label, total: weeks[i] })).slice(0, daysInMonth > 28 ? 5 : 4);
}
