import React, { useEffect, useState } from 'react';
import { View, ScrollView, Pressable, Alert } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { AppText } from '../ui/AppText';
import { CategoryIcon } from '../ui/CategoryIcon';
import { SectionHeader } from '../ui/SectionHeader';
import { QuickActionSheet, type QuickAction } from './QuickActionSheet';
import { fundRepo, transactionRepo, getSetting, setSetting } from '../../repositories';
import { parseFundSource } from '../../utils/funds';
import { formatPHP } from '../../utils/currency';
import { nowIso } from '../../utils/date';
import { theme, makeStyles, useTheme } from '../../theme';
import type { Account, Fund } from '../../domain/types';

// ponytail: a JSON list in the settings table, no migration; a table when buttons need syncing.
const KEY = 'quickActions';

type Props = { accounts: Account[]; funds: Fund[]; onRecorded: () => void };

export function QuickActions({ accounts, funds, onRecorded }: Props) {
  const styles = useStyles();
  const { colors } = useTheme();
  const [actions, setActions] = useState<QuickAction[]>([]);
  const [editing, setEditing] = useState<QuickAction | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [doneId, setDoneId] = useState<string | null>(null);

  useEffect(() => {
    getSetting(KEY).then((raw) => setActions(raw ? JSON.parse(raw) : []));
  }, []);

  async function persist(next: QuickAction[]) {
    setActions(next);
    await setSetting(KEY, JSON.stringify(next));
  }

  function open(action: QuickAction | null) {
    setEditing(action);
    setSheetOpen(true);
  }

  async function run(action: QuickAction) {
    if (busyId) return;
    setBusyId(action.id);
    try {
      const fund = parseFundSource(action.source);
      const note = action.label || 'Quick expense';
      if (fund) {
        await fundRepo.spend(fund.fundId, { accountId: fund.accountId, amount: action.amount, categoryId: action.categoryId, note });
      } else {
        await transactionRepo.create({ type: 'Expense', date: nowIso(), amount: action.amount, accountId: action.source, categoryId: action.categoryId, note });
      }
      setDoneId(action.id);
      setTimeout(() => setDoneId((id) => (id === action.id ? null : id)), 1500);
      onRecorded();
    } catch (e) {
      Alert.alert('Could not record', e instanceof Error ? e.message : 'Try again');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <View style={styles.root}>
      <SectionHeader title="Quick Buttons" />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
        {actions.map((a) => {
          const done = doneId === a.id;
          const name = a.label || 'Quick expense';
          return (
            <Pressable
              key={a.id}
              onPress={() => run(a)}
              onLongPress={() => open(a)}
              accessibilityRole="button"
              accessibilityLabel={`${name}, record ${formatPHP(a.amount)} expense`}
              accessibilityHint="Hold to edit"
              style={({ pressed }) => [styles.button, pressed && styles.pressed]}
            >
              {done ? (
                <Feather name="check" size={18} color={colors.positive} />
              ) : a.icon ? (
                <CategoryIcon name={a.icon} size={18} color={colors.accentPrimary} />
              ) : null}
              <View>
                {a.label ? <AppText variant="labelLg" numberOfLines={1}>{a.label}</AppText> : null}
                <AppText variant="amountXs" color="negative">{done ? 'Recorded' : formatPHP(a.amount)}</AppText>
              </View>
            </Pressable>
          );
        })}
        <Pressable
          onPress={() => open(null)}
          accessibilityRole="button"
          accessibilityLabel="New quick button"
          style={[styles.button, styles.addButton]}
        >
          <Feather name="plus" size={18} color={colors.textSecondary} />
          {actions.length === 0 ? <AppText variant="labelLg" color="textSecondary">Add a one-tap expense</AppText> : null}
        </Pressable>
      </ScrollView>
      <QuickActionSheet
        visible={sheetOpen}
        initial={editing}
        accounts={accounts}
        funds={funds}
        onClose={() => setSheetOpen(false)}
        onSave={async (saved) => {
          await persist(editing ? actions.map((a) => (a.id === saved.id ? saved : a)) : [...actions, saved]);
          setSheetOpen(false);
        }}
        onDelete={async (removed) => {
          await persist(actions.filter((a) => a.id !== removed.id));
          setSheetOpen(false);
        }}
      />
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: { gap: theme.spacing[3] },
  row: { gap: theme.spacing[3] },
  button: {
    minHeight: 52,
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[3],
    paddingHorizontal: theme.spacing[4],
    borderRadius: theme.radius.lg,
    backgroundColor: c.bgSurface,
    borderWidth: 1,
    borderColor: c.borderDefault,
  },
  pressed: { opacity: 0.7 },
  addButton: { borderStyle: 'dashed' },
}));
