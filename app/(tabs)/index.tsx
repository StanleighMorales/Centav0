import React, { useState, useCallback, useEffect, useRef } from 'react';
import {
  View, ScrollView, Pressable, ActivityIndicator, type ScrollViewInstance,
} from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import Reanimated, { FadeIn, FadeOut } from 'react-native-reanimated';
import { AppText } from '../../src/components/ui/AppText';
import { Amount } from '../../src/components/ui/Amount';
import { ScreenHeader } from '../../src/components/ui/ScreenHeader';
import { useCalculator } from '../../src/components/calculator/CalculatorOverlay';
import { EmptyState } from '../../src/components/ui/EmptyState';
import { SectionHeader } from '../../src/components/ui/SectionHeader';
import { AddTransactionSheet } from '../../src/components/dashboard/AddTransactionSheet';
import { AddAccountSheet } from '../../src/components/accounts/AddAccountSheet';
import { TransferSheet } from '../../src/components/transactions/TransferSheet';
import { BottomSheet } from '../../src/components/ui/BottomSheet';
import { ConfirmDialog } from '../../src/components/ui/ConfirmDialog';
import { TransactionRow } from '../../src/components/transactions/TransactionRow';
import { AccountCarousel } from '../../src/components/dashboard/AccountCarousel';
import { NoticeCard } from '../../src/components/dashboard/NoticeCard';
import { FundSheet } from '../../src/components/funds/FundSheet';
import { NewFundSheet } from '../../src/components/funds/NewFundSheet';
import { QuickActions } from '../../src/components/dashboard/QuickActions';
import { accountRepo, categoryRepo, transactionRepo, debtPaymentRepo, fundRepo, getSetting, setSetting } from '../../src/repositories';
import { inRange, periodRangeIso, type Period } from '../../src/utils/date';
import { formatPHP, formatAmount, HIDDEN_AMOUNT } from '../../src/utils/currency';
import { groupAccounts, isCredit, isSavings, isSpending, sumBalance } from '../../src/utils/accounts';
import { allocatedIn, fundTotal } from '../../src/utils/funds';
import { theme, makeStyles, useTheme } from '../../src/theme';
import { TAB_BAR_SPACE } from '../../src/components/nav/FloatingTabBar';
import { onDataChanged } from '../../src/utils/dataEvents';
import { backupAgeLabel, backupIsStale, LAST_BACKUP_KEY } from '../../src/utils/backupRules';
import { materializeRecurringTransactions } from '../../src/db/recurring';
import type { Account, Fund, Transaction } from '../../src/domain/types';

function parseOrder(raw: string | null): string[] {
  try {
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

/** Saved order first; accounts the saved order doesn't know about keep their creation order at the end. */
function sortByOrder(accounts: Account[], order: string[]): Account[] {
  const rank = (id: string) => {
    const i = order.indexOf(id);
    return i === -1 ? Number.MAX_SAFE_INTEGER : i;
  };
  return [...accounts].sort((a, b) => rank(a.id) - rank(b.id));
}

function EyeToggle({ hidden, onPress, label }: { hidden: boolean; onPress: () => void; label: string }) {
  const { colors } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      hitSlop={theme.spacing[4]}
      accessibilityRole="button"
      accessibilityState={{ checked: hidden }}
      accessibilityLabel={`${hidden ? 'Show' : 'Hide'} ${label}`}
    >
      <Feather name={hidden ? 'eye-off' : 'eye'} size={18} color={colors.textSecondary} />
    </Pressable>
  );
}

const PERIOD_KEY = 'dashboardPeriod';
const HIDE_TOTAL_KEY = 'hideTotalBalance';
const HIDE_CREDIT_KEY = 'hideCreditBalance';
const HIDE_SAVINGS_KEY = 'hideSavingsBalance';
const ORDER_KEY = 'accountOrder';
const PERIOD_OPTIONS: { value: Period; label: string }[] = [
  { value: 'day', label: 'Today' },
  { value: 'week', label: 'This Week' },
  { value: 'month', label: 'This Month' },
  { value: 'year', label: 'This Year' },
];
const BALANCE_TABS = ['Savings', 'Credit', 'Allocated'] as const;
type BalanceTab = typeof BALANCE_TABS[number];
const periodLabel = (p: Period) => PERIOD_OPTIONS.find((o) => o.value === p)?.label ?? 'This Month';

export default function DashboardScreen() {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const showCalculator = useCalculator();
  // Off the top, the calculator moves from the header onto the pinned balance card.
  const [scrolled, setScrolled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [totalBalance, setTotalBalance] = useState(0);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [order, setOrder] = useState<string[]>([]);
  const accountMap = Object.fromEntries(accounts.map((a) => [a.id, a.name]));
  const ordered = sortByOrder(accounts, order);
  const creditAccounts = ordered.filter(isCredit);
  const savingsAccounts = ordered.filter(isSavings);
  const totalCredit = sumBalance(creditAccounts);
  const totalSavings = sumBalance(savingsAccounts);
  const [funds, setFunds] = useState<Fund[]>([]);
  const allocatedByAccount = Object.fromEntries(accounts.map((a) => [a.id, allocatedIn(funds, a.id)]));
  // Funds only hold money from spending accounts, so this all comes out of the total balance.
  const totalAllocated = Math.round(funds.reduce((s, f) => s + fundTotal(f), 0) * 100) / 100;
  const freeBalance = Math.round((totalBalance - totalAllocated) * 100) / 100;
  const [openFund, setOpenFund] = useState<Fund | null>(null);
  const [newFundVisible, setNewFundVisible] = useState(false);
  const [deleteFund, setDeleteFund] = useState<Fund | null>(null);
  const [balanceTab, setBalanceTab] = useState<BalanceTab>('Savings');
  const scrollRef = useRef<ScrollViewInstance>(null);
  const fundsY = useRef(0);
  const heroH = useRef(0);
  const [allTxns, setAllTxns] = useState<Transaction[]>([]);
  const [recentFilter, setRecentFilter] = useState<'day' | 'week' | 'all'>('all');
  const [categoryMap, setCategoryMap] = useState<Record<string, string>>({});
  const [monthIncome, setMonthIncome] = useState(0);
  const [monthExpense, setMonthExpense] = useState(0);
  const [addAccountVisible, setAddAccountVisible] = useState(false);
  const [transferSheetVisible, setTransferSheetVisible] = useState(false);
  const [editTransaction, setEditTransaction] = useState<Transaction | null>(null);
  const [pendingUndo, setPendingUndo] = useState<Transaction | null>(null);
  const [period, setPeriod] = useState<Period>('month');
  const [periodOpen, setPeriodOpen] = useState(false);
  const [hideTotal, setHideTotal] = useState(false);
  const [hideCredit, setHideCredit] = useState(false);
  const [hideSavings, setHideSavings] = useState(false);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [stuckBills, setStuckBills] = useState<string[]>([]);

  // Restore the persisted period once on mount so it survives app restarts.
  useEffect(() => {
    getSetting(PERIOD_KEY).then((v) => {
      if (v === 'day' || v === 'week' || v === 'month' || v === 'year') setPeriod(v);
    });
  }, []);

  // quiet: refresh in place (no full-screen loader), so a quick button tap keeps the scroll position.
  const load = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true);
    const stuck = await materializeRecurringTransactions();
    // ponytail: sequential to avoid expo-sqlite concurrent promise queue bug
    const accs = await accountRepo.list();
    const cats = await categoryRepo.list();
    const txns = await transactionRepo.list();
    const debtPayments = await debtPaymentRepo.list();
    setFunds(await fundRepo.list());
    setAccounts(accs);
    setOrder(parseOrder(await getSetting(ORDER_KEY)));
    setTotalBalance(sumBalance(accs.filter(isSpending)));
    const categoryNames: Record<string, string> = Object.fromEntries(cats.map((c) => [c.id, c.name]));
    setCategoryMap(categoryNames);
    // No amounts here: the account's balance may be hidden with the eye toggle.
    setStuckBills(stuck.map(({ rule, notEnough }) => {
      const name = rule.note || (rule.categoryId ? categoryNames[rule.categoryId] : null) || 'Recurring bill';
      const account = accs.find((a) => a.id === rule.accountId)?.name ?? 'its account';
      return notEnough ? `${name}: not enough in ${account}` : `${name}: couldn't post`;
    }));
    setAllTxns(txns);
    const range = periodRangeIso(period);
    const periodTxns = txns.filter((t) => inRange(t.date, range));
    // Payments from before tracking are history, not this period's spending.
    const periodDebtPayments = debtPayments.filter((p) => p.accountId !== null && inRange(p.date, range));
    setMonthIncome(periodTxns.filter((t) => t.type === 'Income').reduce((s, t) => s + t.amount, 0));
    setMonthExpense(
      periodTxns.filter((t) => t.type === 'Expense').reduce((s, t) => s + t.amount, 0)
      + periodDebtPayments.reduce((s, p) => s + p.amount, 0),
    );
    // ponytail: read inside load() so the loader covers it — no flash of a balance meant to stay hidden
    setHideTotal((await getSetting(HIDE_TOTAL_KEY)) === '1');
    setHideCredit((await getSetting(HIDE_CREDIT_KEY)) === '1');
    setHideSavings((await getSetting(HIDE_SAVINGS_KEY)) === '1');
    const lastBackupAt = await getSetting(LAST_BACKUP_KEY);
    setBackupNotice(backupIsStale(lastBackupAt, txns[txns.length - 1]?.date ?? null) ? backupAgeLabel(lastBackupAt) : null);
    setLoading(false);
  }, [period]);

  useFocusEffect(useCallback(() => { load(); }, [load]));
  useEffect(() => onDataChanged(load), [load]);

  const recentTxns = (
    recentFilter === 'all' ? allTxns : allTxns.filter((t) => inRange(t.date, periodRangeIso(recentFilter)))
  ).slice(0, 5);

  async function changePeriod(p: Period) {
    setPeriod(p);
    setPeriodOpen(false);
    await setSetting(PERIOD_KEY, p);
  }

  async function toggleHidden(key: string, next: boolean, set: (v: boolean) => void) {
    set(next);
    await setSetting(key, next ? '1' : '0');
  }

  // `next` is one group's ids reordered — splice them back into the full order, leaving other groups put.
  async function handleReorder(next: string[]) {
    const group = new Set(next);
    let i = 0;
    const merged = ordered.map((a) => (group.has(a.id) ? next[i++] : a.id));
    setOrder(merged);
    await setSetting(ORDER_KEY, JSON.stringify(merged));
  }

  async function handleUndo() {
    if (!pendingUndo) return;
    await transactionRepo.softDelete(pendingUndo.id);
    setPendingUndo(null);
    load();
  }

  return (
    <View style={[styles.root, { paddingTop: insets.top }]}>
      {loading ? (
        <View style={styles.loader}>
          <ActivityIndicator color={colors.accentPrimary} size="large" />
        </View>
      ) : (
        <ScrollView
          ref={scrollRef}
          stickyHeaderIndices={[1]}
          scrollEventThrottle={16}
          onScroll={(e) => setScrolled(e.nativeEvent.contentOffset.y > 0)}
          contentContainerStyle={[styles.scroll, { paddingBottom: TAB_BAR_SPACE + insets.bottom }]}
          showsVerticalScrollIndicator={false}
        >
          <ScreenHeader title="Home" calculatorHidden={scrolled} />

          {/* Hero Balance Card */}
          {/* The sticky wrapper takes its child's style, so this View gives it none of the card's. */}
          <View onLayout={(e) => { heroH.current = e.nativeEvent.layout.height; }}>
            <LinearGradient colors={[colors.heroFrom, colors.heroTo]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.heroCard}>
              <View style={styles.labelRow}>
                <AppText variant="labelSm" color="textSecondary" style={styles.heroLabel}>
                  BALANCE
                </AppText>
                <View style={styles.heroActions}>
                  {scrolled ? (
                    <Reanimated.View
                      entering={FadeIn.duration(theme.motion.standard.duration)}
                      exiting={FadeOut.duration(theme.motion.exit.duration)}
                    >
                      <Pressable
                        onPress={() => showCalculator(true)}
                        hitSlop={theme.spacing[3]}
                        accessibilityRole="button"
                        accessibilityLabel="Calculator"
                      >
                        <MaterialCommunityIcons name="calculator" size={18} color={colors.textSecondary} />
                      </Pressable>
                    </Reanimated.View>
                  ) : null}
                  <EyeToggle
                    hidden={hideTotal}
                    label="balance"
                    onPress={() => toggleHidden(HIDE_TOTAL_KEY, !hideTotal, setHideTotal)}
                  />
                </View>
              </View>
              <View style={styles.heroAmount}>
                <AppText variant="amountMd" color="textSecondary" style={styles.currencySymbol}>
                  {'₱'}
                </AppText>
                <AppText variant="displayLg" numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
                  {hideTotal ? HIDDEN_AMOUNT : formatAmount(freeBalance)}
                </AppText>
              </View>
            </LinearGradient>
          </View>

          {totalAllocated > 0 && (
            <View style={styles.monthCard}>
              <Pressable
                onPress={() => scrollRef.current?.scrollTo({ y: fundsY.current - heroH.current - theme.spacing[4], animated: true })}
                accessibilityRole="button"
                accessibilityLabel={`Allocated ${hideTotal ? 'hidden' : formatPHP(totalAllocated)}. Go to allocated funds`}
                style={styles.monthCol}
              >
                <View style={styles.periodHeader}>
                  <AppText variant="labelSm" color="textMuted" style={styles.heroLabel}>ALLOCATED</AppText>
                  <Feather name="chevron-right" size={12} color={colors.textMuted} />
                </View>
                <Amount value={totalAllocated} variant="amountMd" color="alloc" semanticColor={false} hidden={hideTotal} />
              </Pressable>
              <View style={styles.monthDivider} />
              <View style={styles.monthCol}>
                <AppText variant="labelSm" color="textMuted" style={styles.heroLabel}>TOTAL BALANCE</AppText>
                <Amount value={totalBalance} variant="amountMd" semanticColor={false} hidden={hideTotal} />
              </View>
            </View>
          )}

          {stuckBills.length > 0 && (
            <NoticeCard icon="alert-circle" title="Recurring didn't post" lines={stuckBills} onPress={() => router.push('/recurring')} />
          )}

          {backupNotice && (
            <NoticeCard icon="upload" title="Time to back up" lines={[backupNotice]} onPress={() => router.push('/settings')} />
          )}

          {(() => {
            const tabs = BALANCE_TABS.filter((t) =>
              t === 'Savings' ? savingsAccounts.length > 0 : t === 'Credit' ? creditAccounts.length > 0 : totalAllocated > 0);
            if (tabs.length === 0) return null;
            const tab = tabs.includes(balanceTab) ? balanceTab : tabs[0];
            const panel = {
              Savings: {
                label: 'TOTAL SAVINGS', total: totalSavings, color: 'info' as const, hidden: hideSavings,
                toggle: () => toggleHidden(HIDE_SAVINGS_KEY, !hideSavings, setHideSavings),
                rows: savingsAccounts.map((a) => ({ id: a.id, name: a.name, amount: a.currentBalance })),
              },
              Credit: {
                label: 'TOTAL CREDIT', total: totalCredit, color: 'accentPrimary' as const, hidden: hideCredit,
                toggle: () => toggleHidden(HIDE_CREDIT_KEY, !hideCredit, setHideCredit),
                rows: creditAccounts.map((a) => ({ id: a.id, name: a.name, amount: a.currentBalance })),
              },
              Allocated: {
                label: 'TOTAL ALLOCATED', total: totalAllocated, color: 'alloc' as const, hidden: hideTotal,
                toggle: () => toggleHidden(HIDE_TOTAL_KEY, !hideTotal, setHideTotal),
                rows: funds.filter((f) => fundTotal(f) > 0).map((f) => ({ id: f.id, name: f.name, amount: fundTotal(f) })),
              },
            }[tab];
            return (
              <View style={styles.tabsCard}>
                <View style={styles.tabs} accessibilityRole="tablist">
                  {tabs.map((t) => (
                    <Pressable
                      key={t}
                      onPress={() => setBalanceTab(t)}
                      accessibilityRole="tab"
                      accessibilityLabel={t}
                      accessibilityState={{ selected: t === tab }}
                      style={[styles.tab, t === tab && { borderBottomColor: colors[panel.color] }]}
                    >
                      <AppText variant="labelLg" color={t === tab ? 'textPrimary' : 'textMuted'}>{t}</AppText>
                    </Pressable>
                  ))}
                </View>
                <View style={styles.labelRow}>
                  <AppText variant="labelSm" color="textMuted" style={styles.heroLabel}>{panel.label}</AppText>
                  <EyeToggle hidden={panel.hidden} label={`${tab.toLowerCase()} balance`} onPress={panel.toggle} />
                </View>
                <Amount value={panel.total} variant="amountLg" color={panel.color} semanticColor={false} hidden={panel.hidden} />
                {panel.rows.map((r) => (
                  <View key={r.id} style={styles.creditRow}>
                    <AppText variant="bodySm" color="textMuted">{r.name}</AppText>
                    <Amount value={r.amount} variant="amountSm" color={panel.color} semanticColor={false} hidden={panel.hidden} />
                  </View>
                ))}
              </View>
            );
          })()}

          <SectionHeader
            title="Accounts"
            action={
              <View style={styles.accountsActions}>
                <Pressable
                  onPress={() => setTransferSheetVisible(true)}
                  accessibilityRole="button"
                  accessibilityLabel="Transfer between accounts"
                  style={styles.transferBtn}
                >
                  <Feather name="repeat" size={14} color={colors.accentPrimary} />
                </Pressable>
                <Pressable
                  onPress={() => setAddAccountVisible(true)}
                  accessibilityRole="button"
                  accessibilityLabel="Add account"
                  style={styles.addAccountBtn}
                >
                  <Feather name="plus" size={14} color={colors.onAccent} />
                </Pressable>
              </View>
            }
          />
          {accounts.length === 0 ? (
            <AppText variant="bodySm" color="textMuted" style={styles.emptyHint}>
              No accounts found
            </AppText>
          ) : (
            groupAccounts(ordered).map((group) => (
              <View key={group.label} style={styles.accountGroup}>
                <AppText variant="labelSm" color="textMuted" style={styles.groupLabel}>
                  {group.label.toUpperCase()}
                </AppText>
                <AccountCarousel
                  accounts={group.accounts}
                  onPress={() => router.push('/accounts')}
                  onReorder={handleReorder}
                  allocated={allocatedByAccount}
                />
              </View>
            ))
          )}

          <QuickActions accounts={accounts} funds={funds} onRecorded={() => load(true)} />

          <View onLayout={(e) => { fundsY.current = e.nativeEvent.layout.y; }}>
            <SectionHeader
              title="Allocated Funds"
              action={
                <Pressable
                  onPress={() => setNewFundVisible(true)}
                  accessibilityRole="button"
                  accessibilityLabel="New fund"
                  hitSlop={theme.spacing[3]}
                  style={styles.addFundBtn}
                >
                  <Feather name="plus" size={14} color={colors.alloc} />
                </Pressable>
              }
            />
          </View>
          {funds.length === 0 ? (
            <AppText variant="bodySm" color="textMuted">
              No funds yet. Tap + to set money aside for coffee, a loan, rent...
            </AppText>
          ) : (
            <View style={styles.fundsCard}>
              {funds.map((f, i) => (
                <Pressable
                  key={f.id}
                  onPress={() => setOpenFund(f)}
                  accessibilityRole="button"
                  accessibilityLabel={`${f.name}, ${formatPHP(fundTotal(f))}`}
                  style={[styles.fundRow, i > 0 && styles.fundRowBorder]}
                >
                  <View style={styles.fundIcon}>
                    <Feather name={f.icon as React.ComponentProps<typeof Feather>['name']} size={16} color={colors.alloc} />
                  </View>
                  <View style={styles.fundText}>
                    <AppText variant="body" numberOfLines={1}>{f.name}</AppText>
                    <AppText variant="bodySm" color="textMuted" numberOfLines={1}>
                      {f.holdings.map((h) => accountMap[h.accountId]).join(', ') || 'Empty'}
                    </AppText>
                  </View>
                  <Amount value={fundTotal(f)} color={fundTotal(f) > 0 ? 'alloc' : 'textMuted'} semanticColor={false} hidden={hideTotal} />
                  <Feather name="chevron-right" size={16} color={colors.textMuted} />
                </Pressable>
              ))}
            </View>
          )}

          <Pressable
            onPress={() => setPeriodOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={`Change period, currently ${periodLabel(period)}`}
            style={styles.periodHeader}
          >
            <AppText variant="label" color="textMuted">{periodLabel(period).toUpperCase()}</AppText>
            <Feather name="chevron-down" size={16} color={colors.textMuted} />
          </Pressable>
          <View style={styles.monthCard}>
            <View style={styles.monthCol}>
              <AppText variant="labelLg" color="positive">{'\u25B2'} Income</AppText>
              <AppText variant="amountMd" color="positive">{formatPHP(monthIncome)}</AppText>
            </View>
            <View style={styles.monthDivider} />
            <View style={styles.monthCol}>
              <AppText variant="labelLg" color="negative">{'\u25BC'} Expense</AppText>
              <AppText variant="amountMd" color="negative">{formatPHP(monthExpense)}</AppText>
            </View>
          </View>

          <View style={styles.recentHeader}>
            <AppText variant="h3">Recent</AppText>
            <View style={styles.recentChips}>
              {(['day', 'week', 'all'] as const).map((f) => (
                <Pressable
                  key={f}
                  onPress={() => setRecentFilter(f)}
                  accessibilityRole="button"
                  accessibilityLabel={`Filter recent transactions by ${f}`}
                  accessibilityState={{ selected: recentFilter === f }}
                  style={[styles.recentChip, recentFilter === f && styles.recentChipActive]}
                >
                  <AppText variant="labelSm" color={recentFilter === f ? 'accentPrimary' : 'textSecondary'}>
                    {f === 'day' ? 'Today' : f === 'week' ? 'This Week' : 'All'}
                  </AppText>
                </Pressable>
              ))}
            </View>
          </View>
          {recentTxns.length === 0 ? (
            <EmptyState
              icon="inbox"
              title="No transactions yet"
              subtitle="Tap + to record your first transaction"
            />
          ) : (
            recentTxns.map((txn) => (
              <TransactionRow
                key={txn.id}
                transaction={txn}
                categoryName={txn.type === 'Transfer' ? (accountMap[txn.accountId] ?? 'Unknown') : (categoryMap[txn.categoryId ?? ''] ?? 'Unknown')}
                toAccountName={txn.toAccountId ? accountMap[txn.toAccountId] : undefined}
                onEdit={setEditTransaction}
                onUndo={setPendingUndo}
              />
            ))
          )}
        </ScrollView>
      )}

      <AddTransactionSheet
        visible={editTransaction !== null}
        initial={editTransaction}
        onClose={() => setEditTransaction(null)}
        onSuccess={load}
      />

      <AddAccountSheet
        visible={addAccountVisible}
        onClose={() => setAddAccountVisible(false)}
        onSuccess={load}
      />

      <NewFundSheet
        visible={newFundVisible}
        onClose={() => setNewFundVisible(false)}
        // Open the fund (new, or the existing one with that name) so money can go straight into it.
        onSuccess={async (fundId) => {
          await load();
          setOpenFund((await fundRepo.list()).find((f) => f.id === fundId) ?? null);
        }}
      />

      <FundSheet
        fund={openFund}
        funds={funds}
        accounts={accounts}
        onClose={() => setOpenFund(null)}
        onSuccess={load}
        onDelete={(f) => { setOpenFund(null); setDeleteFund(f); }}
      />

      <ConfirmDialog
        visible={deleteFund !== null}
        title="Delete Fund"
        message={`Delete ${deleteFund?.name ?? 'this fund'}? Its ${formatPHP(deleteFund ? fundTotal(deleteFund) : 0)} goes back to your Balance. No money moves.`}
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (deleteFund) await fundRepo.softDelete(deleteFund.id);
          setDeleteFund(null);
          load();
        }}
        onCancel={() => setDeleteFund(null)}
      />

      <TransferSheet
        visible={transferSheetVisible}
        onClose={() => setTransferSheetVisible(false)}
        onSuccess={load}
      />

      <ConfirmDialog
        visible={pendingUndo !== null}
        title="Undo Transaction"
        message={
          pendingUndo?.type === 'Expense'
            ? `Undo this expense and return ${formatPHP(pendingUndo.amount)} to the account?`
            : `Undo this income and remove ${formatPHP(pendingUndo?.amount ?? 0)} from the account?`
        }
        confirmLabel="Undo"
        onConfirm={handleUndo}
        onCancel={() => setPendingUndo(null)}
      />

      <BottomSheet visible={periodOpen} onClose={() => setPeriodOpen(false)} title="Period">
        {PERIOD_OPTIONS.map((opt) => (
          <Pressable
            key={opt.value}
            onPress={() => changePeriod(opt.value)}
            accessibilityRole="button"
            accessibilityLabel={opt.label}
            accessibilityState={{ selected: opt.value === period }}
            style={styles.periodOption}
          >
            <AppText variant="body" color={opt.value === period ? 'accentPrimary' : 'textPrimary'}>
              {opt.label}
            </AppText>
            {opt.value === period ? (
              <Feather name="check" size={18} color={colors.accentPrimary} />
            ) : null}
          </Pressable>
        ))}
      </BottomSheet>
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  root: {
    flex: 1,
    backgroundColor: c.bgPrimary,
  },
  loader: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    paddingHorizontal: theme.spacing[5],
    gap: theme.spacing[4],
  },
  header: {
    marginTop: theme.spacing[6],
    marginBottom: theme.spacing[2],
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  accountsActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[3],
  },
  transferBtn: {
    width: 24,
    height: 24,
    borderRadius: theme.radius.full,
    borderWidth: 1,
    borderColor: c.accentBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addAccountBtn: {
    width: 24,
    height: 24,
    borderRadius: theme.radius.full,
    backgroundColor: c.accentPrimary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroCard: {
    borderRadius: theme.radius.xl,
    borderWidth: 1,
    borderColor: c.accentBorder,
    padding: theme.spacing[6],
    ...theme.shadows.md,
  },
  heroActions: { flexDirection: 'row', alignItems: 'center', gap: theme.spacing[5] },
  heroLabel: {
    letterSpacing: 1.2,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: theme.spacing[3],
  },
  tabsCard: {
    backgroundColor: c.bgSurface,
    borderRadius: theme.radius.lg,
    padding: theme.spacing[5],
    paddingTop: 0,
    gap: theme.spacing[2],
    borderWidth: 1,
    borderColor: c.borderDefault,
    ...theme.shadows.sm,
  },
  tabs: {
    flexDirection: 'row',
    marginHorizontal: -theme.spacing[5],
    marginBottom: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: c.borderDefault,
  },
  tab: {
    flex: 1,
    minHeight: 44,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
    marginBottom: -1,
  },
  addFundBtn: {
    width: 24,
    height: 24,
    borderRadius: theme.radius.full,
    borderWidth: 1,
    borderColor: c.allocBorder,
    backgroundColor: c.allocSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fundsCard: {
    backgroundColor: c.bgSurface,
    borderRadius: theme.radius.lg,
    paddingHorizontal: theme.spacing[4],
    ...theme.shadows.sm,
  },
  fundRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[3],
    minHeight: 64,
    paddingVertical: theme.spacing[3],
  },
  fundRowBorder: { borderTopWidth: 1, borderTopColor: c.borderDefault },
  fundIcon: {
    width: 36,
    height: 36,
    borderRadius: theme.radius.md,
    backgroundColor: c.allocSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  fundText: { flex: 1, minWidth: 0 },
  creditCard: {
    backgroundColor: c.bgSurface,
    borderRadius: theme.radius.lg,
    padding: theme.spacing[5],
    marginTop: theme.spacing[4],
    gap: theme.spacing[2],
    ...theme.shadows.goldGlow,
  },
  savingsCard: {
    backgroundColor: c.bgSurface,
    borderRadius: theme.radius.lg,
    padding: theme.spacing[5],
    marginTop: theme.spacing[4],
    gap: theme.spacing[2],
    borderWidth: 1,
    borderColor: c.borderDefault,
    ...theme.shadows.sm,
  },
  creditRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: theme.spacing[2],
    borderTopWidth: 1,
    borderTopColor: c.borderDefault,
  },
  heroAmount: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: theme.spacing[2],
  },
  currencySymbol: {
    paddingBottom: theme.spacing[2],
  },
  accountGroup: {
    gap: theme.spacing[3],
  },
  groupLabel: {
    letterSpacing: 1.2,
  },
  emptyHint: {
    marginVertical: theme.spacing[4],
  },
  periodHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: theme.spacing[2],
  },
  periodOption: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: theme.spacing[4],
    borderBottomWidth: 1,
    borderBottomColor: c.borderDefault,
  },
  monthCard: {
    backgroundColor: c.bgSurface,
    borderRadius: theme.radius.lg,
    padding: theme.spacing[5],
    flexDirection: 'row',
    ...theme.shadows.sm,
  },
  monthCol: {
    flex: 1,
    gap: theme.spacing[2],
  },
  monthDivider: {
    width: 1,
    backgroundColor: c.borderDefault,
    marginHorizontal: theme.spacing[4],
  },
  recentHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: theme.spacing[2],
  },
  recentChips: { flexDirection: 'row', gap: theme.spacing[2] },
  recentChip: {
    paddingVertical: theme.spacing[1],
    paddingHorizontal: theme.spacing[3],
    borderRadius: theme.radius.full,
    borderWidth: 1,
    borderColor: c.borderDefault,
  },
  recentChipActive: {
    borderColor: c.accentBorder,
    backgroundColor: c.accentSubtle,
  },
}));
