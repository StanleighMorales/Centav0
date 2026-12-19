import React, { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { BottomSheet, SheetScrollView as ScrollView } from '../ui/BottomSheet';
import { AmountInput } from '../ui/AmountInput';
import { AppTextInput } from '../ui/AppTextInput';
import { Select } from '../ui/Select';
import { Button } from '../ui/Button';
import { AppText } from '../ui/AppText';
import { Amount } from '../ui/Amount';
import { categoryRepo, debtRepo, debtPaymentRepo, fundRepo } from '../../repositories';
import { isSpending } from '../../utils/accounts';
import { freeIn, fundTotal } from '../../utils/funds';
import { formatPHP } from '../../utils/currency';
import { nowIso, displayDate } from '../../utils/date';
import { maxAvailable } from '../../utils/amountLimits';
import { theme, makeStyles, useTheme } from '../../theme';
import type { Account, Category, Debt, DebtType, Fund, FundActivity } from '../../domain/types';

type Mode = 'detail' | 'allocate' | 'spend' | 'edit';

type Props = {
  fund: Fund | null;
  funds: Fund[];
  accounts: Account[];
  onClose: () => void;
  onSuccess: () => void;
  onDelete: (fund: Fund) => void;
};

/** A fund's details, plus its two actions: Allocate (set more aside) and Spend (pay out of it). */
export function FundSheet({ fund: openFund, funds, accounts, onClose, onSuccess, onDelete }: Props) {
  const styles = useStyles();
  const { colors } = useTheme();
  const [mode, setMode] = useState<Mode>('detail');
  const [accountId, setAccountId] = useState<string | null>(null);
  const [amount, setAmount] = useState(0);
  const [editName, setEditName] = useState('');
  const [editAmounts, setEditAmounts] = useState<Record<string, number>>({});
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [purpose, setPurpose] = useState<'expense' | DebtType | null>(null);
  const [debtId, setDebtId] = useState<string | null>(null);
  const [debts, setDebts] = useState<Debt[]>([]);
  const [note, setNote] = useState('');
  const [categories, setCategories] = useState<Category[]>([]);
  const [activity, setActivity] = useState<FundActivity[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  // Keep showing the last fund while the sheet animates closed.
  const last = useRef(openFund);
  if (openFund) last.current = openFund;
  const fund = last.current;

  useEffect(() => {
    setMode('detail');
    setAmount(0);
    setNote('');
    setErrors({});
    if (openFund) {
      Promise.all([categoryRepo.list('Expense'), debtRepo.list(), fundRepo.activity(openFund.id)])
        .then(([cats, rows, spent]) => { setCategories(cats); setDebts(rows); setActivity(spent); })
        .catch(() => setErrors({ amount: 'Could not load payment options. Close and try again.' }));
    }
  }, [openFund?.id]);

  if (!fund) return null;

  const name = (id: string) => accounts.find((a) => a.id === id)?.name ?? 'Account';
  const total = fundTotal(fund);
  const sources = accounts.filter((a) => isSpending(a) && freeIn(a, funds) > 0);
  const account = accounts.find((a) => a.id === accountId);
  const held = fund.holdings.find((h) => h.accountId === accountId)?.amount ?? 0;
  const limit = mode === 'allocate' ? (account ? freeIn(account, funds) : 0) : held;
  const debt = debts.find((d) => d.id === debtId);
  const eligibleDebts = debts.filter((d) => d.debtType === purpose && d.status !== 'Paid' && d.outstandingBalance > 0);
  const maximum = mode === 'allocate'
    ? maxAvailable(limit)
    : maxAvailable(held, account?.currentBalance ?? 0, purpose === 'expense' ? held : debt?.outstandingBalance ?? 0);
  const editableAccounts = accounts.filter((a) => isSpending(a) || fund.holdings.some((h) => h.accountId === a.id));
  const editedTotal = editableAccounts.reduce((sum, a) => sum + (editAmounts[a.id] ?? 0), 0);

  function open(next: Mode) {
    setMode(next);
    setAmount(0);
    setPurpose(null);
    setDebtId(null);
    setCategoryId(null);
    setNote('');
    setErrors({});
    setAccountId(next === 'allocate' ? (sources[0]?.id ?? null) : (fund!.holdings[0]?.accountId ?? null));
    if (next === 'edit') {
      setEditName(fund!.name);
      setEditAmounts(Object.fromEntries(fund!.holdings.map((h) => [h.accountId, h.amount])));
    }
  }

  async function handleEdit() {
    if (!editName.trim()) { setErrors({ name: 'Give the fund a name' }); return; }
    setSaving(true);
    try {
      await fundRepo.update(fund!.id, {
        name: editName,
        holdings: editableAccounts.map((a) => ({ accountId: a.id, amount: editAmounts[a.id] ?? 0 })),
      });
      onSuccess();
      onClose();
    } catch (e) {
      setErrors({ edit: e instanceof Error ? e.message : 'Could not save fund' });
    } finally {
      setSaving(false);
    }
  }

  async function handleSave() {
    const errs: Record<string, string> = {};
    if (!Number.isFinite(amount) || amount <= 0) errs.amount = 'Enter an amount';
    else if (amount > limit) errs.amount = `Only ${formatPHP(Math.max(0, limit))} available`;
    if (!accountId) errs.accountId = 'Select an account';
    if (mode === 'spend') {
      if (!purpose) errs.purpose = 'Choose what this money is paying for';
      else if (purpose === 'expense') {
        if (!categoryId) errs.categoryId = 'Select a category';
      } else {
        if (!debt || !eligibleDebts.some((d) => d.id === debt.id)) errs.debtId = 'Select a debt to repay';
        else if (amount > debt.outstandingBalance) errs.amount = 'Payment is more than the remaining debt';
      }
    }
    if (Object.keys(errs).length > 0) { setErrors(errs); return; }
    setSaving(true);
    try {
      if (mode === 'allocate') await fundRepo.allocate(fund!.id, accountId!, amount);
      else if (purpose === 'expense') await fundRepo.spend(fund!.id, { accountId: accountId!, amount, categoryId: categoryId!, note: note.trim() || fund!.name });
      else await debtPaymentRepo.create(debtId!, { accountId: accountId!, amount, date: nowIso(), fundId: fund!.id });
      onSuccess();
      onClose();
    } catch (e) {
      setErrors({ amount: e instanceof Error ? e.message : 'Could not save' });
    } finally {
      setSaving(false);
    }
  }

  const title = mode === 'detail' ? fund.name : mode === 'edit' ? 'Edit Fund' : mode === 'allocate' ? `Allocate to ${fund.name}` : `Spend from ${fund.name}`;

  return (
    <BottomSheet visible={openFund !== null} onClose={onClose} title={title}>
      <ScrollView key={mode} contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        {mode === 'detail' ? (
          <>
            <View style={styles.headline}>
              <View style={styles.icon}>
                <Feather name={fund.icon as React.ComponentProps<typeof Feather>['name']} size={20} color={colors.alloc} />
              </View>
              <Amount value={total} variant="amountXl" color="alloc" />
            </View>
            {fund.holdings.length > 0 ? (
              <View>
                <AppText variant="labelSm" color="textMuted" style={styles.label}>HELD IN</AppText>
                {fund.holdings.map((h) => (
                  <View key={h.accountId} style={styles.line}>
                    <AppText variant="bodySm" color="textSecondary">{name(h.accountId)}</AppText>
                    <Amount value={h.amount} semanticColor={false} />
                  </View>
                ))}
              </View>
            ) : (
              <AppText variant="bodySm" color="textMuted">Empty. Allocate money from an account to start.</AppText>
            )}
            {activity.length > 0 ? (
              <View>
                <AppText variant="labelSm" color="textMuted" style={styles.label}>ACTIVITY</AppText>
                {activity.map((a) => (
                  <View key={a.id} style={styles.line}>
                    <View style={styles.activityText}>
                      <AppText variant="bodySm" numberOfLines={1}>{a.kind === 'repayment' ? `Repaid ${a.label}` : a.label}</AppText>
                      <AppText variant="labelSm" color="textMuted">{displayDate(a.date)} · {name(a.accountId)}</AppText>
                    </View>
                    <Amount value={-a.amount} semanticColor={false} />
                  </View>
                ))}
              </View>
            ) : null}
            <View style={styles.actions}>
              <Button
                label="Allocate"
                variant="secondary"
                onPress={() => open('allocate')}
                disabled={sources.length === 0}
                style={styles.action}
              />
              <Button label="Spend" onPress={() => open('spend')} disabled={total <= 0} style={styles.action} />
            </View>
            <Button label="Edit Fund" variant="secondary" onPress={() => open('edit')} />
            <Button label="Delete Fund" variant="ghost" onPress={() => onDelete(fund)} />
          </>
        ) : mode === 'edit' ? (
          <>
            <AppTextInput label="Name" value={editName} onChangeText={setEditName} error={errors.name} />
            <AppText variant="bodySm" color="textMuted">Set the total you want reserved in each account. Lower an amount to return money to your free balance, or set it to zero to release it all.</AppText>
            {editableAccounts.map((a) => {
              const previous = fund.holdings.find((h) => h.accountId === a.id)?.amount ?? 0;
              const next = editAmounts[a.id] ?? 0;
              const available = isSpending(a) ? Math.max(0, freeIn(a, funds) + previous) : previous;
              return (
                <View key={a.id} style={styles.editAccount}>
                  <AmountInput label={`Reserved in ${a.name}`} value={next} onChange={(value) => setEditAmounts((current) => ({ ...current, [a.id]: value }))} maxAmount={maxAvailable(available)} maxDisabled={saving} />
                  <AppText variant="bodySm" color={next > previous && next > available ? 'negative' : 'textMuted'}>
                    {formatPHP(available)} available for this fund · {formatPHP(freeIn(a, funds) + previous - next)} free after saving
                  </AppText>
                </View>
              );
            })}
            <View style={styles.line}>
              <AppText variant="bodySm" color="textSecondary">Total reserved after saving</AppText>
              <Amount value={editedTotal} color="alloc" />
            </View>
            {errors.edit ? <AppText variant="bodySm" color="negative">{errors.edit}</AppText> : null}
            <Button label="Save changes" onPress={handleEdit} loading={saving} />
            <Button label="Cancel" variant="ghost" onPress={() => setMode('detail')} disabled={saving} />
          </>
        ) : (
          <>
            <AppText variant="bodySm" color="textMuted">
              {mode === 'allocate'
                ? 'The money stays in the account. It just stops counting toward your Balance.'
                : 'Choose what you are paying for. Repayments update the selected debt and its payment history.'}
            </AppText>
            <AmountInput label="Amount" value={amount} onChange={setAmount} error={errors.amount} maxAmount={maximum} maxDisabled={saving} />
            <Select
              label={mode === 'allocate' ? 'From Account' : 'Paid From'}
              options={
                mode === 'allocate'
                  ? sources.map((a) => ({ label: `${a.name} (${formatPHP(freeIn(a, funds))} free)`, value: a.id }))
                  : fund.holdings.map((h) => ({ label: `${name(h.accountId)} (${formatPHP(h.amount)})`, value: h.accountId }))
              }
              value={accountId}
              onChange={setAccountId}
              error={errors.accountId}
            />
            {mode === 'spend' ? (
              <>
                <Select
                  label="What are you paying for?"
                  options={[
                    { label: 'Everyday expense', value: 'expense' },
                    { label: 'Credit repayment', value: 'Credit' },
                    { label: 'Loan repayment', value: 'Loan' },
                    { label: 'Other debt repayment', value: 'Custom' },
                  ]}
                  value={purpose}
                  onChange={(value) => { setPurpose(value as 'expense' | DebtType); setDebtId(null); setErrors({}); }}
                  placeholder="Choose a payment purpose…"
                  error={errors.purpose}
                />
                {purpose === 'expense' ? <Select
                  label="Category"
                  options={categories.map((c) => ({ label: c.name, value: c.id }))}
                  value={categoryId}
                  onChange={setCategoryId}
                  error={errors.categoryId}
                /> : null}
                {purpose && purpose !== 'expense' ? (
                  <>
                    <Select
                      label={purpose === 'Credit' ? 'Credit to repay' : purpose === 'Loan' ? 'Loan to repay' : 'Debt to repay'}
                      options={eligibleDebts.map((d) => ({ label: `${d.creditor} (${formatPHP(d.outstandingBalance)} left)`, value: d.id }))}
                      value={debtId}
                      onChange={setDebtId}
                      error={errors.debtId}
                    />
                    {eligibleDebts.length === 0 ? <AppText variant="bodySm" color="textMuted">No unpaid debts of this type. Add one in Ledger first.</AppText> : null}
                    {debt && amount > 0 && amount <= debt.outstandingBalance ? (
                      <AppText variant="bodySm" color="textSecondary">{debt.creditor} after payment: {formatPHP(debt.outstandingBalance - amount)} remaining</AppText>
                    ) : null}
                  </>
                ) : null}
                {purpose === 'expense' ? <AppTextInput label="Note (optional)" value={note} onChangeText={setNote} placeholder={fund.name} /> : null}
              </>
            ) : null}
            {account && amount > 0 && amount <= limit ? (
              <View style={styles.preview}>
                <AppText variant="bodySm" color="textSecondary">
                  {account.name} after: {formatPHP(account.currentBalance - (mode === 'spend' ? amount : 0))} actual,{' '}
                  {formatPHP(freeIn(account, funds) - (mode === 'allocate' ? amount : 0))} free
                </AppText>
              </View>
            ) : null}
            <Button label={mode === 'allocate' ? 'Allocate' : purpose && purpose !== 'expense' ? 'Record repayment' : 'Record expense'} onPress={handleSave} loading={saving} disabled={mode === 'spend' && !purpose} />
            <Button label="Back" variant="ghost" onPress={() => setMode('detail')} />
          </>
        )}
        <View style={styles.bottomPad} />
      </ScrollView>
    </BottomSheet>
  );
}

const useStyles = makeStyles((c) => ({
  form: { gap: theme.spacing[5] },
  headline: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing[4] },
  icon: {
    width: 44,
    height: 44,
    borderRadius: theme.radius.md,
    backgroundColor: c.allocSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  label: { letterSpacing: 1.2, marginBottom: theme.spacing[1] },
  line: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: theme.spacing[3],
    borderTopWidth: 1,
    borderTopColor: c.borderDefault,
  },
  activityText: { flex: 1, minWidth: 0, marginRight: theme.spacing[3] },
  actions: { flexDirection: 'row', gap: theme.spacing[3] },
  action: { flex: 1 },
  editAccount: { gap: theme.spacing[2] },
  preview: {
    backgroundColor: c.bgSurface,
    borderRadius: theme.radius.md,
    padding: theme.spacing[4],
  },
  bottomPad: { height: theme.spacing[5] },
}));
