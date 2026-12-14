import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { BottomSheet, SheetScrollView as ScrollView } from '../ui/BottomSheet';
import { AppTextInput } from '../ui/AppTextInput';
import { AmountInput } from '../ui/AmountInput';
import { Select } from '../ui/Select';
import { Button } from '../ui/Button';
import { AppText } from '../ui/AppText';
import { IconPicker } from '../categories/IconPicker';
import { categoryRepo } from '../../repositories';
import { isSpending } from '../../utils/accounts';
import { fundSourceOptions, parseFundSource } from '../../utils/funds';
import { maxAvailable } from '../../utils/amountLimits';
import { formatPHP } from '../../utils/currency';
import { newId } from '../../utils/id';
import { theme, makeStyles } from '../../theme';
import type { Account, Category, Fund } from '../../domain/types';

/** A one-tap expense. `source` is an account id, or a fund source (see utils/funds). */
export type QuickAction = {
  id: string;
  label: string;
  icon: string | null;
  amount: number;
  categoryId: string;
  source: string;
};

type Props = {
  visible: boolean;
  /** The button being edited; null adds a new one. */
  initial: QuickAction | null;
  accounts: Account[];
  funds: Fund[];
  onClose: () => void;
  onSave: (action: QuickAction) => void;
  onDelete: (action: QuickAction) => void;
};

export function QuickActionSheet({ visible, initial, accounts, funds, onClose, onSave, onDelete }: Props) {
  const styles = useStyles();
  const [label, setLabel] = useState('');
  const [icon, setIcon] = useState<string | null>(null);
  const [amount, setAmount] = useState(0);
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [source, setSource] = useState<string | null>(null);
  const [categories, setCategories] = useState<Category[]>([]);
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!visible) return;
    setLabel(initial?.label ?? '');
    setIcon(initial?.icon ?? null);
    setAmount(initial?.amount ?? 0);
    setCategoryId(initial?.categoryId ?? null);
    setSource(initial?.source ?? null);
    setErrors({});
    categoryRepo.list('Expense').then(setCategories);
  }, [visible]);

  const spending = accounts.filter(isSpending);
  const fundPick = source ? parseFundSource(source) : null;
  const payingAccount = spending.find((a) => a.id === (fundPick?.accountId ?? source));
  const fundHeld = funds.find((f) => f.id === fundPick?.fundId)?.holdings.find((h) => h.accountId === fundPick?.accountId)?.amount ?? 0;
  const maximum = fundPick ? maxAvailable(fundHeld, payingAccount?.currentBalance ?? 0) : maxAvailable(payingAccount?.currentBalance ?? 0);
  const sourceOptions = [
    ...spending.map((a) => ({ label: `${a.name} (${formatPHP(a.currentBalance)})`, value: a.id })),
    ...fundSourceOptions(funds, spending, formatPHP),
  ];

  function handleSave() {
    const errs: Record<string, string> = {};
    if (!label.trim() && !icon) errs.label = 'Give it a label, an icon, or both';
    if (amount <= 0) errs.amount = 'Enter an amount';
    if (!categoryId) errs.categoryId = 'Select a category';
    if (!source) errs.source = 'Select where the money comes from';
    if (Object.keys(errs).length > 0) { setErrors(errs); return; }
    onSave({ id: initial?.id ?? newId(), label: label.trim(), icon, amount, categoryId: categoryId!, source: source! });
  }

  return (
    <BottomSheet visible={visible} onClose={onClose} title={initial ? 'Edit Quick Button' : 'New Quick Button'}>
      {/* Keyed so AmountInput, which keeps its own text, starts from this button's amount. */}
      <ScrollView key={initial?.id ?? 'new'} contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <AppText variant="bodySm" color="textMuted">
          One tap records this expense. Hold the button later to edit it.
        </AppText>
        <AppTextInput label="Label (optional with an icon)" value={label} onChangeText={setLabel} placeholder="e.g. Coffee" error={errors.label} />
        {/* Tapping the chosen icon again clears it, for a label-only button. */}
        <IconPicker value={icon} onChange={(i) => setIcon(i === icon ? null : i)} />
        <AmountInput label="Amount" value={amount} onChange={setAmount} error={errors.amount} maxAmount={maximum} />
        <Select
          label="Category"
          options={categories.map((c) => ({ label: c.name, value: c.id }))}
          value={categoryId}
          onChange={setCategoryId}
          error={errors.categoryId}
        />
        <Select
          label="Pay From"
          options={sourceOptions}
          value={source}
          onChange={setSource}
          placeholder="Account or fund…"
          error={errors.source}
        />
        <Button label={initial ? 'Save Button' : 'Add Button'} onPress={handleSave} />
        {initial ? <Button label="Delete Button" variant="ghost" onPress={() => onDelete(initial)} /> : null}
        <View style={styles.bottomPad} />
      </ScrollView>
    </BottomSheet>
  );
}

const useStyles = makeStyles(() => ({
  form: { gap: theme.spacing[5] },
  bottomPad: { height: theme.spacing[5] },
}));
