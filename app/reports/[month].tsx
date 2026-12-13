import React, { useState, useCallback } from 'react';
import { View, ScrollView, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { AppText } from '../../src/components/ui/AppText';
import { EmptyState } from '../../src/components/ui/EmptyState';
import { transactionRepo, debtPaymentRepo, categoryRepo } from '../../src/repositories';
import { formatPHP } from '../../src/utils/currency';
import { calendarMonthRangeIso, displayDate, inRange } from '../../src/utils/date';
import {
  categoryTotals, DEBT_PAYMENTS, percentChange, reportEntries, weeklyTotals,
  type ReportEntry, type ReportKind,
} from '../../src/utils/monthlyReport';
import { theme, makeStyles, useTheme } from '../../src/theme';

const WEEK_CHART_HEIGHT = 84;

function monthLabel(y: number, m: number): string {
  return new Date(Date.UTC(y, m, 15)).toLocaleDateString('en-PH', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

function shiftMonth(y: number, m: number, by: number): { y: number; m: number } {
  const d = new Date(Date.UTC(y, m + by, 1));
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() };
}

const monthKey = ({ y, m }: { y: number; m: number }) => `${y}-${String(m + 1).padStart(2, '0')}`;

export default function MonthReportScreen() {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const params = useLocalSearchParams<{ month: string; kind?: string }>();
  const [yStr, mStr] = (params.month ?? '').split('-');
  const y = Number(yStr);
  const m = Number(mStr) - 1;
  const kind: ReportKind = params.kind === 'Income' ? 'Income' : 'Expense';
  const isExpense = kind === 'Expense';
  const amountColor = isExpense ? 'negative' : 'positive';

  const [current, setCurrent] = useState<ReportEntry[]>([]);
  const [previous, setPrevious] = useState<ReportEntry[]>([]);
  const [names, setNames] = useState<Map<string, string>>(new Map());
  const [selectedCat, setSelectedCat] = useState<string | null | undefined>(undefined);

  const prev = shiftMonth(y, m, -1);
  const next = shiftMonth(y, m, 1);
  const t = new Date(Date.now() + 8 * 60 * 60 * 1000);
  const isCurrentMonth = y === t.getUTCFullYear() && m === t.getUTCMonth();
  const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const daysElapsed = isCurrentMonth ? t.getUTCDate() : daysInMonth;

  const load = useCallback(async () => {
    const range = calendarMonthRangeIso(y, m);
    const before = shiftMonth(y, m, -1);
    const prevRange = calendarMonthRangeIso(before.y, before.m);
    const span = { from: prevRange.from, to: range.to };
    const [transactions, debtPayments, categories] = await Promise.all([
      transactionRepo.list(span), debtPaymentRepo.list(span), categoryRepo.list(),
    ]);
    const all = reportEntries(transactions, debtPayments);
    setCurrent(all.filter((e) => inRange(e.date, range)));
    setPrevious(all.filter((e) => inRange(e.date, prevRange)));
    setNames(new Map(categories.map((c) => [c.id, c.name])));
    setSelectedCat(undefined);
  }, [y, m]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (!Number.isInteger(y) || !(m >= 0 && m < 12)) {
    return <EmptyState icon="alert-circle" title="Month not found" />;
  }

  const catName = (id: string | null) =>
    id === DEBT_PAYMENTS ? 'Debt Payments' : id === null ? 'Uncategorized' : names.get(id) ?? 'Uncategorized';

  const entries = current.filter((e) => e.kind === kind);
  const total = entries.reduce((s, e) => s + e.amount, 0);
  const prevTotal = previous.filter((e) => e.kind === kind).reduce((s, e) => s + e.amount, 0);
  const change = percentChange(total, prevTotal);
  const good = change !== null && (change < 0) === isExpense;
  const income = current.filter((e) => e.kind === 'Income').reduce((s, e) => s + e.amount, 0);
  const expense = current.filter((e) => e.kind === 'Expense').reduce((s, e) => s + e.amount, 0);
  const net = income - expense;

  const cats = categoryTotals(entries);
  const weeks = weeklyTotals(entries, daysInMonth);
  const weekMax = Math.max(0, ...weeks.map((w) => w.total));

  const byDay = new Map<string, number>();
  for (const e of entries) {
    const day = displayDate(e.date);
    byDay.set(day, (byDay.get(day) ?? 0) + e.amount);
  }
  const biggestDay = [...byDay].reduce<[string, number] | null>((a, b) => (!a || b[1] > a[1] ? b : a), null);

  const listed = selectedCat !== undefined
    ? entries.filter((e) => e.categoryId === selectedCat).sort((a, b) => b.date.localeCompare(a.date))
    : isExpense
      ? [...entries].sort((a, b) => b.amount - a.amount).slice(0, 5)
      : [...entries].sort((a, b) => b.date.localeCompare(a.date));
  const listTitle = selectedCat !== undefined
    ? catName(selectedCat).toUpperCase()
    : isExpense ? 'BIGGEST EXPENSES' : 'ALL INCOME THIS MONTH';

  const goMonth = (to: { y: number; m: number }) => router.setParams({ month: monthKey(to) });

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Go back" style={styles.backBtn}>
          <Feather name="chevron-left" size={22} color={colors.textSecondary} />
          <AppText variant="bodySm" color="textSecondary">Reports</AppText>
        </Pressable>
        <View style={[styles.badge, { backgroundColor: isExpense ? colors.negativeBg : colors.positiveBg }]}>
          <AppText variant="label" color={amountColor}>{isExpense ? 'Expenses' : 'Income'}</AppText>
        </View>
      </View>

      <View style={styles.monthNav}>
        <Pressable onPress={() => goMonth(prev)} accessibilityRole="button" accessibilityLabel={monthLabel(prev.y, prev.m)} style={styles.iconBtn}>
          <Feather name="chevron-left" size={20} color={colors.textSecondary} />
        </Pressable>
        <AppText variant="h2">{monthLabel(y, m)}</AppText>
        <Pressable
          onPress={() => goMonth(next)}
          disabled={isCurrentMonth}
          accessibilityRole="button"
          accessibilityLabel={monthLabel(next.y, next.m)}
          accessibilityState={{ disabled: isCurrentMonth }}
          style={[styles.iconBtn, isCurrentMonth && styles.disabled]}
        >
          <Feather name="chevron-right" size={20} color={colors.textSecondary} />
        </Pressable>
      </View>

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[styles.scroll, { paddingBottom: 32 + insets.bottom }]}>
        <View style={[styles.card, styles.hero]}>
          <AppText variant="labelSm" color="textMuted">
            {isExpense ? 'TOTAL SPENT' : 'TOTAL RECEIVED'}{isCurrentMonth ? ' SO FAR' : ''}
          </AppText>
          <AppText variant="amountXl" color={amountColor} numberOfLines={1} adjustsFontSizeToFit>{formatPHP(total)}</AppText>
          <AppText variant="bodySm" color="textSecondary" style={styles.center}>
            {change === null ? (
              `Nothing to compare in ${monthLabel(prev.y, prev.m).split(' ')[0]}`
            ) : (
              <>
                <AppText variant="amountXs" color={good ? 'positive' : 'negative'}>
                  {change > 0 ? '▲' : change < 0 ? '▼' : '–'} {Math.abs(change).toFixed(1)}%
                </AppText>
                {` vs ${monthLabel(prev.y, prev.m).split(' ')[0]} (${formatPHP(prevTotal)})`}
              </>
            )}
          </AppText>
          <View style={styles.divider} />
          <View style={styles.statsRow}>
            <Stat label={isExpense ? 'Transactions' : 'Entries'} value={String(entries.length)} />
            {isExpense ? (
              <>
                <Stat label="Daily avg" value={formatPHP(total / daysElapsed)} />
                <Stat label="Biggest day" value={biggestDay ? biggestDay[0].replace(/, \d{4}$/, '') : '—'} />
              </>
            ) : (
              <>
                <Stat label="Sources" value={String(cats.length)} />
                <Stat label="Saved" value={income > 0 ? `${Math.round((net / income) * 100)}%` : '—'} />
              </>
            )}
          </View>
        </View>

        {entries.length === 0 ? (
          <EmptyState
            icon="bar-chart-2"
            title={isExpense ? 'No expenses this month' : 'No income this month'}
          />
        ) : (
          <>
            {isExpense ? (
              <View style={styles.card}>
                <AppText variant="labelSm" color="textMuted">BY WEEK</AppText>
                <View style={styles.weekChart}>
                  {weeks.map((w) => (
                    <View key={w.label} style={styles.weekSlot}>
                      <AppText variant="amountXs" color="textSecondary" numberOfLines={1} adjustsFontSizeToFit>
                        {w.total >= 1000 ? `${(w.total / 1000).toFixed(1)}k` : Math.round(w.total)}
                      </AppText>
                      <View
                        style={[
                          styles.weekBar,
                          { height: weekMax > 0 ? Math.max(theme.spacing[1], (w.total / weekMax) * WEEK_CHART_HEIGHT) : theme.spacing[1] },
                        ]}
                      />
                    </View>
                  ))}
                </View>
                <View style={styles.weekLabels}>
                  {weeks.map((w) => (
                    <AppText key={w.label} variant="labelSm" color="textMuted" style={styles.weekLabel}>{w.label}</AppText>
                  ))}
                </View>
              </View>
            ) : null}

            <View style={styles.section}>
              <View style={styles.sectionRow}>
                <AppText variant="labelSm" color="textMuted">{isExpense ? 'BY CATEGORY' : 'BY SOURCE'}</AppText>
                <AppText variant="labelSm" color="textMuted">Tap to filter</AppText>
              </View>
              {cats.map((c) => {
                const selected = selectedCat === c.categoryId;
                return (
                  <Pressable
                    key={c.categoryId ?? 'none'}
                    onPress={() => setSelectedCat(selected ? undefined : c.categoryId)}
                    accessibilityRole="button"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`${catName(c.categoryId)}, ${formatPHP(c.total)}, ${Math.round(c.percent)} percent`}
                    style={[styles.catRow, selected && styles.catSelected]}
                  >
                    <View style={styles.catHeader}>
                      <AppText variant="bodySm" style={styles.flex} numberOfLines={1}>{catName(c.categoryId)}</AppText>
                      <AppText variant="amountXs" color="textSecondary">{Math.round(c.percent)}%</AppText>
                      <AppText variant="amountSm" color={amountColor}>{formatPHP(c.total)}</AppText>
                    </View>
                    <View style={styles.barTrack}>
                      <View style={[styles.barFill, { width: `${cats[0].total > 0 ? (c.total / cats[0].total) * 100 : 0}%` }]} />
                    </View>
                  </Pressable>
                );
              })}
            </View>

            <View style={styles.section}>
              <View style={styles.sectionRow}>
                <AppText variant="labelSm" color="textMuted">{listTitle}</AppText>
                {selectedCat !== undefined ? (
                  <Pressable onPress={() => setSelectedCat(undefined)} accessibilityRole="button" accessibilityLabel="Clear filter" hitSlop={12}>
                    <AppText variant="labelSm" color="textSecondary">Clear</AppText>
                  </Pressable>
                ) : null}
              </View>
              <View style={styles.list}>
                {listed.map((e, i) => (
                  <View key={e.id} style={[styles.row, i > 0 && styles.rowBorder]}>
                    <View style={styles.flex}>
                      <AppText variant="body" numberOfLines={1}>{e.note || catName(e.categoryId)}</AppText>
                      <AppText variant="label" color="textMuted" numberOfLines={1}>
                        {displayDate(e.date)} · {catName(e.categoryId)}
                      </AppText>
                    </View>
                    <AppText variant="amountSm" color={amountColor}>{formatPHP(e.amount)}</AppText>
                  </View>
                ))}
              </View>
            </View>
          </>
        )}

        <Pressable
          onPress={() => router.setParams({ kind: isExpense ? 'Income' : 'Expense' })}
          accessibilityRole="button"
          accessibilityLabel={`View ${isExpense ? 'income' : 'expenses'} for ${monthLabel(y, m)}`}
          style={styles.netCard}
        >
          <View style={styles.flex}>
            <AppText variant="label" color="textMuted">{monthLabel(y, m).split(' ')[0]} net (income − expenses)</AppText>
            <AppText variant="amountMd" color={net >= 0 ? 'positive' : 'negative'}>{net >= 0 ? '+' : ''}{formatPHP(net)}</AppText>
          </View>
          <AppText variant="bodySm" color="textSecondary">View {isExpense ? 'income' : 'expenses'}</AppText>
          <Feather name="chevron-right" size={16} color={colors.textMuted} />
        </Pressable>
      </ScrollView>
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  const styles = useStyles();
  return (
    <View style={styles.stat}>
      <AppText variant="labelSm" color="textMuted" numberOfLines={1}>{label}</AppText>
      <AppText variant="amountSm" numberOfLines={1} adjustsFontSizeToFit>{value}</AppText>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  container: { flex: 1, backgroundColor: c.bgPrimary, paddingHorizontal: theme.spacing[5], gap: theme.spacing[3] },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: theme.spacing[4] },
  backBtn: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing[2], minHeight: 44 },
  badge: { borderRadius: theme.radius.full, paddingVertical: theme.spacing[2], paddingHorizontal: theme.spacing[4] },
  monthNav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  iconBtn: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.3 },
  scroll: { gap: theme.spacing[5], paddingTop: theme.spacing[2] },
  card: {
    backgroundColor: c.bgSurface,
    borderRadius: theme.radius.lg,
    padding: theme.spacing[5],
    gap: theme.spacing[4],
    ...theme.shadows.sm,
  },
  hero: { alignItems: 'center', gap: theme.spacing[3] },
  center: { textAlign: 'center' },
  divider: { height: 1, backgroundColor: c.borderDefault, alignSelf: 'stretch' },
  statsRow: { flexDirection: 'row', gap: theme.spacing[3], alignSelf: 'stretch' },
  stat: { flex: 1, gap: theme.spacing[2], alignItems: 'center' },
  weekChart: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: theme.spacing[4],
    height: WEEK_CHART_HEIGHT + 20,
    borderBottomWidth: 1,
    borderBottomColor: c.borderDefault,
  },
  weekSlot: { flex: 1, alignItems: 'center', justifyContent: 'flex-end', gap: theme.spacing[2] },
  weekBar: {
    alignSelf: 'stretch',
    backgroundColor: c.negative,
    borderTopLeftRadius: theme.radius.sm,
    borderTopRightRadius: theme.radius.sm,
  },
  weekLabels: { flexDirection: 'row', gap: theme.spacing[4] },
  weekLabel: { flex: 1, textAlign: 'center' },
  section: { gap: theme.spacing[3] },
  sectionRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  catRow: { gap: theme.spacing[3], paddingVertical: theme.spacing[3], paddingHorizontal: theme.spacing[3], borderRadius: theme.radius.md },
  catSelected: { backgroundColor: c.bgSurface },
  catHeader: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing[4] },
  barTrack: { height: 4, backgroundColor: c.bgElevated, borderRadius: theme.radius.full, overflow: 'hidden' },
  barFill: { height: 4, backgroundColor: c.accentPrimary, borderRadius: theme.radius.full },
  list: { backgroundColor: c.bgSurface, borderRadius: theme.radius.lg, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing[4], minHeight: 64, paddingHorizontal: theme.spacing[5] },
  rowBorder: { borderTopWidth: 1, borderTopColor: c.borderDefault },
  flex: { flex: 1, gap: theme.spacing[1] },
  netCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[4],
    padding: theme.spacing[5],
    borderWidth: 1,
    borderColor: c.borderDefault,
    borderRadius: theme.radius.lg,
  },
}));
