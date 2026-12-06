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
import { categoryRepo, fundRepo } from '../../repositories';
import { isSpending } from '../../utils/accounts';
import { freeIn, fundTotal } from '../../utils/funds';
import { formatPHP } from '../../utils/currency';
import { theme, makeStyles, useTheme } from '../../theme';
import type { Account, Category, Fund } from '../../domain/types';

type Mode = 'detail' | 'allocate' | 'spend';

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
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [categories, setCategories] = useState<Category[]>([]);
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
    if (openFund) categoryRepo.list().then((cats) => setCategories(cats.filter((c) => c.type === 'Expense')));
  }, [openFund?.id]);

  if (!fund) return null;

  const name = (id: string) => accounts.find((a) => a.id === id)?.name ?? 'Account';
  const total = fundTotal(fund);
  const sources = accounts.filter((a) => isSpending(a) && freeIn(a, funds) > 0);
  const account = accounts.find((a) => a.id === accountId);
  const held = fund.holdings.find((h) => h.accountId === accountId)?.amount ?? 0;
  const limit = mode === 'allocate' ? (account ? freeIn(account, funds) : 0) : held;

  function open(next: Mode) {
    setMode(next);
    setAmount(0);
    setErrors({});
    setAccountId(next === 'allocate' ? (sources[0]?.id ?? null) : (fund!.holdings[0]?.accountId ?? null));
  }

  async function handleSave() {
    const errs: Record<string, string> = {};
    if (amount <= 0) errs.amount = 'Enter an amount';
    else if (amount > limit) errs.amount = `Only ${formatPHP(Math.max(0, limit))} available`;
    if (!accountId) errs.accountId = 'Select an account';
    if (mode === 'spend' && !categoryId) errs.categoryId = 'Select a category';
    if (Object.keys(errs).length > 0) { setErrors(errs); return; }
    setSaving(true);
    try {
      if (mode === 'allocate') await fundRepo.allocate(fund!.id, accountId!, amount);
      else await fundRepo.spend(fund!.id, { accountId: accountId!, amount, categoryId: categoryId!, note: note.trim() || fund!.name });
      onSuccess();
      onClose();
    } catch (e) {
      setErrors({ amount: e instanceof Error ? e.message : 'Could not save' });
    } finally {
      setSaving(false);
    }
  }

  const title = mode === 'detail' ? fund.name : mode === 'allocate' ? `Allocate to ${fund.name}` : `Spend from ${fund.name}`;

  return (
    <BottomSheet visible={openFund !== null} onClose={onClose} title={title}>
      <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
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
            <Button label="Delete Fund" variant="ghost" onPress={() => onDelete(fund)} />
          </>
        ) : (
          <>
            <AppText variant="bodySm" color="textMuted">
              {mode === 'allocate'
                ? 'The money stays in the account. It just stops counting toward your Balance.'
                : 'Records an expense from the account, paid with this fund.'}
            </AppText>
            <AmountInput label="Amount" value={amount} onChange={setAmount} error={errors.amount} />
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
                  label="Category"
                  options={categories.map((c) => ({ label: c.name, value: c.id }))}
                  value={categoryId}
                  onChange={setCategoryId}
                  error={errors.categoryId}
                />
                <AppTextInput label="Note (optional)" value={note} onChangeText={setNote} placeholder={fund.name} />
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
            <Button label={mode === 'allocate' ? 'Allocate' : 'Spend'} onPress={handleSave} loading={saving} />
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
  actions: { flexDirection: 'row', gap: theme.spacing[3] },
  action: { flex: 1 },
  preview: {
    backgroundColor: c.bgSurface,
    borderRadius: theme.radius.md,
    padding: theme.spacing[4],
  },
  bottomPad: { height: theme.spacing[5] },
}));
