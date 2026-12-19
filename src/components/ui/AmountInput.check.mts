// Run: node --experimental-strip-types src/components/ui/AmountInput.check.mts
// Execute the actual components with a minimal hook host; native views are inspected as element trees.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

function compile(file: URL, dependencies: (name: string) => any): any {
  const source = readFileSync(file, 'utf8');
  const exports = {};
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React, esModuleInterop: true } }).outputText;
  vm.runInNewContext(compiled, { exports, require: dependencies });
  return exports;
}
const pureNames = ['currency', 'amountLimits', 'funds', 'accounts', 'accumulated'];
const pureCache: Record<string, any> = {};
function pure(name: string): any {
  return pureCache[name] ??= compile(new URL(`../../utils/${name}.ts`, import.meta.url), (dependency) => pure(dependency.replace('./', '')));
}
const { maxAvailable } = pure('amountLimits');
assert.equal(maxAvailable(1000, 4200, 5000), 1000);
assert.equal(maxAvailable(10000, 4200, 5000), 4200);
assert.equal(maxAvailable(10000, 4200, 100), 100);
assert.equal(maxAvailable(12.349), 12.35);
for (const limits of [[], [0], [-1], [NaN], [Infinity], [1, NaN]]) assert.equal(maxAvailable(...limits), 0);

type Element = { type: any; props: any };
function harness(relativeFile: string, repos: any) {
  const slots: any[] = [];
  let cursor = 0, effects: (() => void)[] = [], tree: Element;
  const react = {
    createElement: (type: any, props: any, ...children: any[]) => ({ type, props: { ...props, children } }),
    useState(initial: any) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = typeof initial === 'function' ? initial() : initial;
      return [slots[index], (value: any) => { slots[index] = typeof value === 'function' ? value(slots[index]) : value; }];
    },
    useRef(initial: any) {
      const index = cursor++;
      if (!(index in slots)) slots[index] = { current: initial };
      return slots[index];
    },
    useEffect(body: () => void, deps: any[]) {
      const index = cursor++;
      if (!slots[index] || deps.some((value, i) => !Object.is(value, slots[index][i]))) effects.push(body);
      slots[index] = deps;
    },
  };
  const placeholders = new Proxy({}, { get: (_, key) => key === '__esModule' ? true : key });
  const loaded = compile(new URL(relativeFile, import.meta.url), (name) => {
    if (name === 'react') return react;
    if (name === '../../repositories') return repos;
    if (name === '../../theme') return { makeStyles: () => () => ({}), useTheme: () => ({ colors: {} }) };
    if (name === '../../utils/date') return { nowIso: () => '2026-12-14T00:00:00Z' };
    const utility = name.split('/').at(-1)!;
    if (pureNames.includes(utility)) return pure(utility);
    return placeholders;
  });
  const Component = Object.values(loaded)[0] as (props: any) => Element;
  return {
    render(props: any) { cursor = 0; effects = []; tree = Component(props); effects.forEach((body) => body()); },
    find(type: string, predicate: (props: any) => boolean = () => true) {
      function search(node: any): any {
        if (!node || typeof node !== 'object') return null;
        if (node.type === type && predicate(node.props)) return node.props;
        return (node.props?.children ?? []).flat(Infinity).map(search).find(Boolean);
      }
      const found = search(tree);
      assert.ok(found, `Expected ${type} in ${relativeFile}`);
      return found;
    },
    async settle(props: any) {
      // Let the components' sequential repository reads settle before inspecting their next render.
      for (let i = 0; i < 20; i++) await Promise.resolve();
      this.render(props);
    },
  };
}
const accounts = [
  { id: 'cash', name: 'Cash', currentBalance: 5000, allowsOverdraft: false, isSavings: false },
  { id: 'bank', name: 'Bank', currentBalance: 300, allowsOverdraft: false, isSavings: false },
  { id: 'empty', name: 'Empty', currentBalance: 0, allowsOverdraft: false, isSavings: false },
];
const fund = { id: 'fund', name: 'Loan', icon: 'home', holdings: [{ accountId: 'cash', amount: 4200 }] };
const otherFund = { id: 'other', name: 'Rent', holdings: [{ accountId: 'cash', amount: 500 }] };
const debts = [{ id: 'loan', creditor: 'Loan', debtType: 'Loan', outstandingBalance: 1000, status: 'Open' }];
const repos = {
  accountRepo: { list: async () => accounts }, categoryRepo: { list: async () => [] },
  fundRepo: { list: async () => [fund, otherFund], activity: async () => [] }, debtRepo: { list: async () => debts },
  transactionItemRepo: { listByTransaction: async () => [] }, lendingPersonRepo: { list: async () => [] },
};
const props = { visible: true, onClose() {}, onSuccess() {} };

let value = 1;
const input = harness('./AmountInput.tsx', repos);
const inputProps = () => ({ label: 'Amount', value, onChange: (next: number) => { value = next; }, maxAmount: 123.45 });
input.render(inputProps());
input.find('TextInput').onChangeText('1.'); input.render(inputProps());
assert.equal(input.find('TextInput').value, '1.');
input.find('Pressable').onPress(); input.render(inputProps()); input.render(inputProps());
assert.equal(value, 123.45);
assert.equal(input.find('TextInput').value, '123.45', 'Max syncs after typing a trailing decimal');
input.render({ ...inputProps(), maxAmount: 0 }); assert.equal(input.find('Pressable').disabled, true);
input.render({ ...inputProps(), maxDisabled: true }); assert.equal(input.find('Pressable').disabled, true);
input.render({ ...inputProps(), maxAmount: undefined });
// An input without a known maximum does not render a Max control.
assert.throws(() => input.find('Pressable'));

const transfer = harness('../transactions/TransferSheet.tsx', repos);
transfer.render(props); await transfer.settle(props);
assert.equal(transfer.find('AmountInput').maxAmount, 5000);
transfer.find('Select', (p) => p.label === 'From Account').onChange('bank'); transfer.render(props);
assert.equal(transfer.find('AmountInput').maxAmount, 300);
assert.equal(transfer.find('Select', (p) => p.label === 'To Account').value, null);
transfer.find('Select', (p) => p.label === 'From Account').onChange('empty'); transfer.render(props);
assert.equal(transfer.find('AmountInput').maxAmount, 0);

const fundSheet = harness('../funds/FundSheet.tsx', repos);
const fundProps = { ...props, fund, funds: [fund, otherFund], accounts, onDelete() {} };
fundSheet.render(fundProps); await fundSheet.settle(fundProps);
fundSheet.find('Button', (p) => p.label === 'Allocate').onPress(); fundSheet.render(fundProps);
assert.equal(fundSheet.find('AmountInput').maxAmount, 300, 'allocation uses free money, excluding all reservations');
fundSheet.find('Button', (p) => p.label === 'Back').onPress(); fundSheet.render(fundProps);
fundSheet.find('Button', (p) => p.label === 'Edit Fund').onPress(); fundSheet.render(fundProps);
assert.equal(fundSheet.find('AmountInput', (p) => p.label === 'Reserved in Cash').maxAmount, 4500, 'edit Max includes this fund but excludes other funds');
fundSheet.find('Button', (p) => p.label === 'Cancel').onPress(); fundSheet.render(fundProps);
fundSheet.find('Button', (p) => p.label === 'Spend').onPress(); fundSheet.render(fundProps);
assert.equal(fundSheet.find('AmountInput').maxAmount, 0, 'choose the payment purpose first');
fundSheet.find('Select', (p) => p.label === 'What are you paying for?').onChange('expense'); fundSheet.render(fundProps);
assert.equal(fundSheet.find('AmountInput').maxAmount, 4200);
fundSheet.find('Select', (p) => p.label === 'What are you paying for?').onChange('Loan'); fundSheet.render(fundProps);
fundSheet.find('Select', (p) => p.label === 'Loan to repay').onChange('loan'); fundSheet.render(fundProps);
assert.equal(fundSheet.find('AmountInput').maxAmount, 1000, 'fund repayment is capped by the debt owed');

const payment = harness('../debts/AddPaymentSheet.tsx', repos);
const paymentProps = { ...props, debtId: 'loan', creditor: 'Loan', outstandingBalance: 10000 };
payment.render(paymentProps); await payment.settle(paymentProps);
payment.find('Pressable', (p) => p.accessibilityLabel?.startsWith('Pay custom')).onPress(); payment.render(paymentProps);
payment.find('Select', (p) => p.label === 'From Account').onChange('fund:fund:cash'); payment.render(paymentProps);
assert.equal(payment.find('AmountInput').maxAmount, 4200);
payment.find('Select', (p) => p.label === 'From Account').onChange('__accumulated__'); payment.render(paymentProps);
assert.equal(payment.find('AmountInput').maxAmount, 5300);
payment.render({ ...paymentProps, outstandingBalance: 100 });
assert.equal(payment.find('AmountInput').maxAmount, 100);

const expense = harness('../dashboard/AddTransactionSheet.tsx', repos);
expense.render(props); await expense.settle(props);
assert.equal(expense.find('AmountInput').maxAmount, 5000);
expense.find('Select', (p) => p.label === 'Account').onChange('__accumulated__'); expense.render(props);
assert.equal(expense.find('AmountInput').maxAmount, 5300);
expense.find('Segmented').onChange('Income'); expense.render(props);
assert.equal(expense.find('AmountInput').maxAmount, undefined, 'income has no known maximum');
const editProps = { ...props, initial: { id: 'expense', amount: 200, type: 'Expense', accountId: 'cash', date: '2026-12-14' } };
expense.render(editProps); await expense.settle(editProps);
assert.equal(expense.find('AmountInput').maxAmount, 5200, 'editing credits the old expense back before computing Max');
const incomeEditProps = { ...props, initial: { ...editProps.initial, type: 'Income' } };
expense.render(incomeEditProps); await expense.settle(incomeEditProps);
expense.find('Segmented').onChange('Expense'); expense.render(incomeEditProps);
assert.equal(expense.find('AmountInput').maxAmount, 4800, 'changing income into an expense first reverses the original income');

// Paying from a fund: capped by the fund, saved against its account, and kept on the fund when edited.
const writes: any[] = [];
const savingRepos = { ...repos, transactionRepo: {
  create: async (input: any) => { writes.push(input); return { id: 'new' }; },
  update: async (_: string, input: any) => { writes.push(input); return { id: 'expense' }; },
}, transactionItemRepo: { listByTransaction: async () => [], replaceForTransaction: async () => {} } };
const source = (p: any) => p.label === 'Account';
const save = (p: any) => typeof p.label === 'string' && p.label.startsWith('Save');
const fromFund = harness('../dashboard/AddTransactionSheet.tsx', savingRepos);
fromFund.render(props); await fromFund.settle(props);
assert.ok(fromFund.find('Select', source).options.some((o: any) => o.value === 'fund:fund:cash'), 'funds are offered for new expenses');
fromFund.find('Select', source).onChange('fund:fund:cash');
fromFund.find('Select', (p) => p.label === 'Category').onChange('food');
fromFund.render(props);
assert.equal(fromFund.find('AmountInput').maxAmount, 4200, 'Max is what the fund holds, not the account balance');
fromFund.find('AmountInput').onChange(4200.01); fromFund.render(props);
await fromFund.find('Button', save).onPress(); fromFund.render(props);
assert.equal(writes.length, 0, 'more than the fund holds is refused');
assert.match(fromFund.find('AmountInput').error, /left in Loan/);
fromFund.find('AmountInput').onChange(100); fromFund.render(props);
await fromFund.find('Button', save).onPress();
assert.equal(writes[0].accountId, 'cash'); assert.equal(writes[0].fundId, 'fund'); assert.equal(writes[0].amount, 100);
fromFund.find('Segmented').onChange('Income'); fromFund.render(props);
assert.equal(fromFund.find('Select', source).value, 'cash', 'income falls back to the account holding the fund');
assert.ok(!fromFund.find('Select', source).options.some((o: any) => o.value.startsWith('fund:')), 'funds are not offered for income');
fromFund.find('Segmented').onChange('Expense'); fromFund.render(props);
fromFund.find('Select', (p) => p.label === 'Category').onChange('food'); fromFund.render(props);
await fromFund.find('Button', save).onPress();
assert.equal(writes[1].accountId, 'cash'); assert.equal(writes[1].fundId, undefined, 'an ordinary account expense names no fund');

const fundEdit = harness('../dashboard/AddTransactionSheet.tsx', savingRepos);
const fundEditProps = { ...props, initial: { ...editProps.initial, fundId: 'fund' } };
fundEdit.render(fundEditProps); await fundEdit.settle(fundEditProps);
assert.equal(fundEdit.find('AmountInput').maxAmount, 4400, 'editing adds the old amount back to the fund');
const deletedFundProps = { ...props, initial: { ...editProps.initial, fundId: 'gone' } };
fundEdit.render(deletedFundProps); await fundEdit.settle(deletedFundProps);
assert.equal(fundEdit.find('AmountInput').maxAmount, 5200, 'a deleted fund no longer limits the edit');

const quick = harness('../dashboard/QuickActionSheet.tsx', repos);
const quickProps = { ...props, initial: null, accounts, funds: [fund], onSave() {}, onDelete() {} };
quick.render(quickProps); await quick.settle(quickProps);
quick.find('Select', (p) => p.label === 'Pay From').onChange('fund:fund:cash'); quick.render(quickProps);
assert.equal(quick.find('AmountInput').maxAmount, 4200);
quick.find('Select', (p) => p.label === 'Pay From').onChange('bank'); quick.render(quickProps);
assert.equal(quick.find('AmountInput').maxAmount, 300);

const lending = harness('../lending/AddLendingSheet.tsx', repos);
lending.render(props); await lending.settle(props);
lending.find('Select', (p) => p.label === 'From Account').onChange('bank'); lending.render(props);
assert.equal(lending.find('AmountInput').maxAmount, 300);
const received = harness('../lending/AddLendingPaymentSheet.tsx', repos);
const receivedProps = { ...props, lendingId: 'lent', personName: 'Sam', outstandingBalance: 800 };
received.render(receivedProps); await received.settle(receivedProps);
received.find('Pressable', (p) => p.accessibilityLabel === 'Pay custom amount').onPress(); received.render(receivedProps);
assert.equal(received.find('AmountInput').maxAmount, 800, 'incoming repayments use the amount owed, not the destination account balance');
console.log('AmountInput.check: shared Max, transfers, allocations, expenses, debt payments, quick expenses, and lending passed');
