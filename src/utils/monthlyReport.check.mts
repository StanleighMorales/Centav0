// Self-check for monthlyReport.ts. No test framework in this repo — run it directly:
//   node --experimental-strip-types src/utils/monthlyReport.check.mts
import assert from 'node:assert';
import { categoryTotals, DEBT_PAYMENTS, monthlyTotals, percentChange, reportEntries, weeklyTotals } from './monthlyReport.ts';

const tx = (id: string, date: string, amount: number, type: string, categoryId: string | null = 'food') =>
  ({ id, date, amount, type, categoryId, note: null }) as any;

const entries = reportEntries(
  [
    tx('a', '2026-01-10T04:00:00.000Z', 100.1, 'Expense'),
    tx('b', '2026-01-20T04:00:00.000Z', 0.2, 'Expense', 'bills'),
    tx('c', '2026-01-15T04:00:00.000Z', 5000, 'Income', 'salary'),
    tx('d', '2026-01-15T04:00:00.000Z', 999, 'Transfer'),
    // 2026-01-31 20:00 UTC is Feb 1 04:00 in Manila.
    tx('e', '2026-01-31T20:00:00.000Z', 50, 'Expense'),
    tx('f', '2025-12-31T04:00:00.000Z', 70, 'Expense'),
  ],
  [
    { id: 'p1', date: '2026-02-03T04:00:00.000Z', amount: 300, accountId: 'acc' } as any,
    { id: 'p2', date: '2026-02-03T04:00:00.000Z', amount: 900, accountId: null } as any,
  ],
);

assert.ok(!entries.some((e) => e.id === 'd'), 'transfers are not income or spending');
assert.ok(!entries.some((e) => e.id === 'p2'), 'pre-tracking debt payments are history');
assert.strictEqual(entries.find((e) => e.id === 'p1')?.categoryId, DEBT_PAYMENTS);

const exp = monthlyTotals(entries, 'Expense', 2026);
assert.strictEqual(exp.length, 12);
assert.deepStrictEqual([exp[0].total, exp[0].count], [100.3, 2], 'January, rounded to centavos');
assert.deepStrictEqual([exp[1].total, exp[1].count], [350, 2], 'Manila month line + debt payment');
assert.strictEqual(monthlyTotals(entries, 'Income', 2026)[0].total, 5000);
assert.strictEqual(monthlyTotals(entries, 'Expense', 2025)[11].total, 70, 'other years stay out');

assert.strictEqual(percentChange(110, 100)?.toFixed(1), '10.0');
assert.strictEqual(percentChange(50, 0), null, 'nothing to compare against');

const jan = entries.filter((e) => e.kind === 'Expense' && e.date >= '2026-01' && e.date < '2026-01-31');
assert.deepStrictEqual(categoryTotals(jan).map((c) => c.categoryId), ['food', 'bills'], 'largest first');

const weeks = weeklyTotals(jan, 31);
assert.deepStrictEqual(weeks.map((w) => w.total), [0, 100.1, 0.2, 0, 0], 'Jan 10 is in 8–14, Jan 20 in 15–21');
assert.strictEqual(weeks[4].label, '29–31');
assert.strictEqual(weeklyTotals([], 28).length, 4, 'February 2026 has no fifth week');

console.log('monthlyReport.check: ok');
