// Self-check for funds.ts. No test framework in this repo — run it directly:
//   node --experimental-strip-types src/utils/funds.check.mts
import assert from 'node:assert';
import { allocatedIn, freeIn, fundTotal } from './funds.ts';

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

console.log('funds.check: ok');
