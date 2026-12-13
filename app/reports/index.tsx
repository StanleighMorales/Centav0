import React, { useState, useCallback } from 'react';
import { View, ScrollView, Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect, useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { AppText } from '../../src/components/ui/AppText';
import { Segmented } from '../../src/components/ui/Segmented';
import { transactionRepo, debtPaymentRepo } from '../../src/repositories';
import { formatPHP } from '../../src/utils/currency';
import { calendarMonthRangeIso } from '../../src/utils/date';
import { monthlyTotals, percentChange, reportEntries, type ReportEntry, type ReportKind } from '../../src/utils/monthlyReport';
import { theme, makeStyles, useTheme } from '../../src/theme';

const KINDS = ['Expenses', 'Income'] as const;
type KindLabel = (typeof KINDS)[number];
const toKind = (label: KindLabel): ReportKind => (label === 'Expenses' ? 'Expense' : 'Income');

const MONTH_NAMES = Array.from({ length: 12 }, (_, m) =>
  new Date(Date.UTC(2026, m, 15)).toLocaleDateString('en-PH', { month: 'long', timeZone: 'UTC' }),
);
const CHART_HEIGHT = 120;

function manilaNow() {
  const t = new Date(Date.now() + 8 * 60 * 60 * 1000);
  return { y: t.getUTCFullYear(), m: t.getUTCMonth(), d: t.getUTCDate() };
}

export default function ReportsScreen() {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const now = manilaNow();
  const [year, setYear] = useState(now.y);
  const [kindLabel, setKindLabel] = useState<KindLabel>('Expenses');
  const [entries, setEntries] = useState<ReportEntry[]>([]);

  const load = useCallback(async () => {
    const range = { from: calendarMonthRangeIso(year, 0).from, to: calendarMonthRangeIso(year, 11).to };
    const [transactions, debtPayments] = await Promise.all([transactionRepo.list(range), debtPaymentRepo.list(range)]);
    setEntries(reportEntries(transactions, debtPayments));
  }, [year]);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  const kind = toKind(kindLabel);
  const isExpense = kind === 'Expense';
  const amountColor = isExpense ? 'negative' : 'positive';
  const isCurrentYear = year === now.y;
  // Up to date: the current year stops at this month.
  const months = monthlyTotals(entries, kind, year).slice(0, isCurrentYear ? now.m + 1 : 12);
  const total = months.reduce((s, m) => s + m.total, 0);
  const net = monthlyTotals(entries, 'Income', year).reduce((s, m) => s + m.total, 0)
    - monthlyTotals(entries, 'Expense', year).reduce((s, m) => s + m.total, 0);
  // The running month would drag the average and the low down, so only finished months count.
  const finished = isCurrentYear ? months.slice(0, -1) : months;
  const average = finished.length ? finished.reduce((s, m) => s + m.total, 0) / finished.length : 0;
  const highest = finished.length ? finished.reduce((a, b) => (b.total > a.total ? b : a)) : null;
  const lowest = finished.length ? finished.reduce((a, b) => (b.total < a.total ? b : a)) : null;
  const max = Math.max(0, ...months.map((m) => m.total));
  const daysInThisMonth = new Date(Date.UTC(now.y, now.m + 1, 0)).getUTCDate();

  const openMonth = (month: number) =>
    router.push({ pathname: '/reports/[month]', params: { month: `${year}-${String(month + 1).padStart(2, '0')}`, kind } });

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <AppText variant="h2" style={styles.title}>Reports</AppText>

      <View style={styles.yearNav}>
        <Pressable onPress={() => setYear((y) => y - 1)} accessibilityRole="button" accessibilityLabel={`Show ${year - 1}`} style={styles.iconBtn}>
          <Feather name="chevron-left" size={22} color={colors.textSecondary} />
        </Pressable>
        <View style={styles.yearTitle}>
          <AppText variant="h4">{year}</AppText>
          <AppText variant="label" color="textSecondary">
            {isCurrentYear ? `January – ${MONTH_NAMES[now.m]} ${now.d}` : 'January – December'}
          </AppText>
        </View>
        <Pressable
          onPress={() => setYear((y) => y + 1)}
          disabled={isCurrentYear}
          accessibilityRole="button"
          accessibilityLabel={`Show ${year + 1}`}
          accessibilityState={{ disabled: isCurrentYear }}
          style={[styles.iconBtn, isCurrentYear && styles.disabled]}
        >
          <Feather name="chevron-right" size={22} color={colors.textSecondary} />
        </Pressable>
      </View>

      <Segmented options={KINDS} value={kindLabel} onChange={setKindLabel} />

      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={[styles.scroll, { paddingBottom: 32 + insets.bottom }]}>
        <View style={styles.card}>
          <AppText variant="labelSm" color="textMuted">
            {isExpense ? 'TOTAL EXPENSES' : 'TOTAL INCOME'} · {year}{isCurrentYear ? ' TO DATE' : ''}
          </AppText>
          <AppText variant="amountLg" color={amountColor} numberOfLines={1} adjustsFontSizeToFit>{formatPHP(total)}</AppText>
          <View style={styles.divider} />
          <View style={styles.statsRow}>
            <Stat label="Monthly avg" value={formatPHP(average)} />
            <Stat label={highest ? `Highest · ${MONTH_NAMES[highest.month].slice(0, 3)}` : 'Highest'} value={highest ? formatPHP(highest.total) : '—'} />
            <Stat label={lowest ? `Lowest · ${MONTH_NAMES[lowest.month].slice(0, 3)}` : 'Lowest'} value={lowest ? formatPHP(lowest.total) : '—'} />
          </View>
          <AppText variant="label" color="textSecondary">
            Net {year}{isCurrentYear ? ' so far' : ''}{'  '}
            <AppText variant="amountXs" color={net >= 0 ? 'positive' : 'negative'}>{net >= 0 ? '+' : ''}{formatPHP(net)}</AppText>
          </AppText>
        </View>

        <View style={styles.card}>
          <View style={styles.sectionRow}>
            <AppText variant="labelSm" color="textMuted">BY MONTH</AppText>
            <AppText variant="labelSm" color="textMuted">Tap a bar for details</AppText>
          </View>
          <View style={styles.chart}>
            {months.map((m) => {
              const running = isCurrentYear && m.month === now.m;
              return (
                <Pressable
                  key={m.month}
                  onPress={() => openMonth(m.month)}
                  accessibilityRole="button"
                  accessibilityLabel={`${MONTH_NAMES[m.month]}, ${formatPHP(m.total)}`}
                  style={styles.barSlot}
                >
                  <View
                    style={[
                      styles.bar,
                      {
                        height: max > 0 ? Math.max(theme.spacing[2], (m.total / max) * CHART_HEIGHT) : theme.spacing[2],
                        backgroundColor: running ? colors.borderStrong : colors[amountColor],
                      },
                    ]}
                  />
                </Pressable>
              );
            })}
          </View>
          <View style={styles.chartLabels}>
            {months.map((m) => (
              <AppText key={m.month} variant="labelSm" color="textMuted" style={styles.chartLabel}>{MONTH_NAMES[m.month][0]}</AppText>
            ))}
          </View>
        </View>

        <View style={styles.sectionRow}>
          <AppText variant="labelSm" color="textMuted">MONTHS</AppText>
          <AppText variant="labelSm" color="textMuted">vs previous month</AppText>
        </View>
        <View style={styles.list}>
          {months.map((m, i) => {
            const running = isCurrentYear && m.month === now.m;
            const change = i > 0 ? percentChange(m.total, months[i - 1].total) : null;
            // Spending more is bad, earning more is good.
            const good = change !== null && (change < 0) === isExpense;
            const noun = isExpense ? 'transaction' : 'entry';
            const plural = isExpense ? 'transactions' : 'entries';
            return (
              <Pressable
                key={m.month}
                onPress={() => openMonth(m.month)}
                accessibilityRole="button"
                accessibilityLabel={`${MONTH_NAMES[m.month]} ${isExpense ? 'expenses' : 'income'}, ${formatPHP(m.total)}`}
                style={({ pressed }) => [styles.row, i > 0 && styles.rowBorder, pressed && styles.pressed]}
              >
                <View style={styles.flex}>
                  <AppText variant="body">{MONTH_NAMES[m.month]}</AppText>
                  <AppText variant="label" color="textMuted">{m.count} {m.count === 1 ? noun : plural}</AppText>
                </View>
                <View style={styles.rowAmounts}>
                  <AppText variant="amountSm" color={amountColor}>{formatPHP(m.total)}</AppText>
                  <AppText variant="amountXs" color={running || change === null ? 'textMuted' : good ? 'positive' : 'negative'}>
                    {running
                      ? `so far · ${now.d} of ${daysInThisMonth} days`
                      : change === null
                        ? '—'
                        : `${change > 0 ? '▲' : change < 0 ? '▼' : '–'} ${Math.abs(change).toFixed(1)}%`}
                  </AppText>
                </View>
                <Feather name="chevron-right" size={16} color={colors.textMuted} />
              </Pressable>
            );
          })}
        </View>
      </ScrollView>
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  const styles = useStyles();
  return (
    <View style={styles.stat}>
      <AppText variant="labelSm" color="textMuted" numberOfLines={1}>{label}</AppText>
      <AppText variant="amountXs" numberOfLines={1} adjustsFontSizeToFit>{value}</AppText>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  container: { flex: 1, backgroundColor: c.bgPrimary, paddingHorizontal: theme.spacing[5], gap: theme.spacing[4] },
  title: { marginTop: theme.spacing[7] },
  yearNav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  yearTitle: { alignItems: 'center' },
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
  divider: { height: 1, backgroundColor: c.borderDefault },
  statsRow: { flexDirection: 'row', gap: theme.spacing[3] },
  stat: { flex: 1, gap: theme.spacing[2] },
  sectionRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' },
  chart: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: theme.spacing[2],
    height: CHART_HEIGHT,
    borderBottomWidth: 1,
    borderBottomColor: c.borderDefault,
  },
  barSlot: { flex: 1, height: CHART_HEIGHT, justifyContent: 'flex-end' },
  bar: { borderTopLeftRadius: theme.radius.sm, borderTopRightRadius: theme.radius.sm },
  chartLabels: { flexDirection: 'row', gap: theme.spacing[2] },
  chartLabel: { flex: 1, textAlign: 'center' },
  list: { backgroundColor: c.bgSurface, borderRadius: theme.radius.lg, overflow: 'hidden' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[4],
    minHeight: 64,
    paddingLeft: theme.spacing[5],
    paddingRight: theme.spacing[4],
  },
  rowBorder: { borderTopWidth: 1, borderTopColor: c.borderDefault },
  pressed: { backgroundColor: c.bgElevated },
  flex: { flex: 1, gap: theme.spacing[1] },
  rowAmounts: { alignItems: 'flex-end', gap: theme.spacing[1] },
}));
