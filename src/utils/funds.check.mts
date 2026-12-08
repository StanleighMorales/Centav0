// Self-check for funds.ts. No test framework in this repo — run it directly:
//   node --experimental-strip-types src/utils/funds.check.mts
import assert from 'node:assert';
import { allocatedIn, freeIn, fundSource, fundSourceOptions, fundTotal, parseFundSource } from './funds.ts';

const fund = (holdings: { accountId: string; amount: number }[]) => ({ holdings }) as any;
const account = (id: string, currentBalance: number) => ({ id, currentBalance }) as any;

const coffee = fund([{ accountId: 'gcash', amount: 100 }]);
const loan = fund([{ accountId: 'gcash', amount: 0.1 }, { accountId: 'bdo', amount: 2500 }]);

assert.strictEqual(fundTotal(loan), 2500.1, 'a fund totals its holdings across accounts');
assert.strictEqual(allocatedIn([coffee, loan], 'gcash'), 100.1, 'an account sums what every fund holds in it');
assert.strictEqual(allocatedIn([coffee], 'cash'), 0, 'an account no fund uses has nothing allocated');
// The example from the feature: ₱500 GCash with ₱100 for Coffee shows ₱400.
assert.strictEqual(freeIn(account('gcash', 500), [coffee]), 400, 'free is balance minus allocated');
assert.strictEqual(freeIn(account('gcash', 0.3), [fund([{ accountId: 'gcash', amount: 0.1 }]), fund([{ accountId: 'gcash', amount: 0.2 }])]), 0, 'rounds to centavos');
assert.strictEqual(freeIn(account('gcash', 50), [coffee]), -50, 'spending into a fund shows as negative free');

assert.deepStrictEqual(parseFundSource(fundSource('f1', 'gcash')), { fundId: 'f1', accountId: 'gcash' }, 'a fund source round-trips');
assert.strictEqual(parseFundSource('gcash'), null, 'a plain account id is not a fund source');
const named = { id: 'f1', name: 'Coffee', holdings: [{ accountId: 'gcash', amount: 100 }, { accountId: 'gone', amount: 5 }] } as any;
assert.deepStrictEqual(
  fundSourceOptions([named], [{ id: 'gcash', name: 'GCash' } as any], (n) => `P${n}`),
  [{ label: 'Coffee fund · GCash (P100)', value: 'fund:f1:gcash' }],
  'one option per holding, skipping accounts not listed',
);

console.log('funds.check: ok');
