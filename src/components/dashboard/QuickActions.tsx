import React, { useEffect, useState } from 'react';
import { View, ScrollView, Pressable, Alert, Modal, AccessibilityInfo, StyleSheet, useWindowDimensions } from 'react-native';
import Reanimated, { FadeIn, FadeOut, ZoomIn, withSpring, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { Check, ReceiptText, X } from 'lucide-react-native';
import { AppText } from '../ui/AppText';
import { CategoryIcon } from '../ui/CategoryIcon';
import { TAB_BAR_SPACE } from '../nav/FloatingTabBar';
import { QuickActionSheet, type QuickAction } from './QuickActionSheet';
import { fundRepo, transactionRepo, getSetting, setSetting } from '../../repositories';
import { parseFundSource } from '../../utils/funds';
import { formatPHP } from '../../utils/currency';
import { nowIso } from '../../utils/date';
import { theme, makeStyles, useTheme } from '../../theme';
import type { Account, Fund } from '../../domain/types';

// ponytail: a JSON list in the settings table, no migration; a table when buttons need syncing.
const KEY = 'quickActions';
const LAUNCHER = 52;
const SPRING = { damping: 18, stiffness: 220, mass: 0.8 };

// The grid grows out of the launcher: up from its corner, with a little overshoot.
function panelIn() {
  'worklet';
  return {
    initialValues: { opacity: 0, transform: [{ translateY: 24 }, { scale: 0.86 }] },
    animations: {
      opacity: withTiming(1, { duration: theme.motion.standard.duration }),
      transform: [{ translateY: withSpring(0, SPRING) }, { scale: withSpring(1, SPRING) }],
    },
  };
}
function panelOut() {
  'worklet';
  const timing = { duration: theme.motion.exit.duration };
  return {
    initialValues: { opacity: 1, transform: [{ translateY: 0 }, { scale: 1 }] },
    animations: {
      opacity: withTiming(0, timing),
      transform: [{ translateY: withTiming(16, timing) }, { scale: withTiming(0.92, timing) }],
    },
  };
}

type Props = { accounts: Account[]; funds: Fund[]; onRecorded: () => void };

/** A floating button above the tab bar that opens a grid of one-tap expenses. */
export function QuickActions({ accounts, funds, onRecorded }: Props) {
  const styles = useStyles();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { height: screenHeight } = useWindowDimensions();
  const [actions, setActions] = useState<QuickAction[]>([]);
  // `open` drives the enter/exit animations; the Modal stays up until the exit animation is done.
  const [open, setOpen] = useState(false);
  const [modalUp, setModalUp] = useState(false);
  const [editing, setEditing] = useState<QuickAction | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    getSetting(KEY).then((raw) => setActions(raw ? JSON.parse(raw) : []));
  }, []);

  const bottom = TAB_BAR_SPACE - theme.spacing[3] + insets.bottom;
  const panelBottom = bottom + LAUNCHER + theme.spacing[3];

  function show() {
    setModalUp(true);
    setOpen(true);
  }

  function hide(after?: () => void) {
    setOpen(false);
    setTimeout(() => { setModalUp(false); after?.(); }, theme.motion.exit.duration);
  }

  async function persist(next: QuickAction[]) {
    setActions(next);
    await setSetting(KEY, JSON.stringify(next));
  }

  function edit(action: QuickAction | null) {
    hide(() => { setEditing(action); setSheetOpen(true); });
  }

  async function run(action: QuickAction) {
    if (busy) return;
    setBusy(true);
    try {
      const fund = parseFundSource(action.source);
      const note = action.label || 'Quick expense';
      if (fund) {
        await fundRepo.spend(fund.fundId, { accountId: fund.accountId, amount: action.amount, categoryId: action.categoryId, note });
      } else {
        await transactionRepo.create({ type: 'Expense', date: nowIso(), amount: action.amount, accountId: action.source, categoryId: action.categoryId, note });
      }
      hide();
      setDone(true);
      setTimeout(() => setDone(false), 1600);
      AccessibilityInfo.announceForAccessibility(`${note}, ${formatPHP(action.amount)} recorded`);
      onRecorded();
    } catch (e) {
      Alert.alert('Could not record', e instanceof Error ? e.message : 'Try again');
    } finally {
      setBusy(false);
    }
  }

  const launcherIcon = (name: 'receipt' | 'check' | 'close', color: string) => (
    <Reanimated.View key={name} entering={ZoomIn.springify().damping(14)} style={styles.launcherIcon}>
      {name === 'check' ? <Check size={22} color={color} /> : name === 'close' ? <X size={22} color={color} /> : <ReceiptText size={22} color={color} />}
    </Reanimated.View>
  );

  return (
    <>
      <Pressable
        onPress={show}
        accessibilityRole="button"
        accessibilityLabel="Quick expenses"
        accessibilityHint="Opens your one-tap expense buttons"
        style={({ pressed }) => [styles.launcher, { bottom }, pressed && styles.pressed]}
      >
        {done ? launcherIcon('check', colors.positive) : launcherIcon('receipt', colors.accentPrimary)}
        <AppText variant="labelLg" color="accentText">{done ? 'Recorded' : 'Quick expenses'}</AppText>
      </Pressable>

      <Modal visible={modalUp} transparent animationType="none" statusBarTranslucent onRequestClose={() => hide()}>
        {open ? (
          <Reanimated.View entering={FadeIn.duration(theme.motion.standard.duration)} exiting={FadeOut.duration(theme.motion.exit.duration)} style={styles.backdrop}>
            <Pressable style={styles.fill} onPress={() => hide()} accessibilityLabel="Close quick expenses" />
          </Reanimated.View>
        ) : null}

        {open ? (
          <Reanimated.View entering={panelIn} exiting={panelOut} style={[styles.panel, { bottom: panelBottom, maxHeight: screenHeight - panelBottom - insets.top - theme.spacing[5] }]}>
            <View style={styles.panelHeader}>
              <AppText variant="labelSm" color="textMuted">QUICK EXPENSES</AppText>
              <AppText variant="labelSm" color="textMuted">Hold to edit</AppText>
            </View>
            {/* Grows with the buttons up to the top of the screen, then scrolls. */}
            <ScrollView style={styles.gridScroll} contentContainerStyle={styles.grid} showsVerticalScrollIndicator={false}>
              {actions.map((a, i) => (
                <Reanimated.View key={a.id} entering={ZoomIn.delay(60 + i * 35).springify().damping(15)} style={styles.cell}>
                  <Pressable
                    onPress={() => run(a)}
                    onLongPress={() => edit(a)}
                    disabled={busy}
                    accessibilityRole="button"
                    accessibilityLabel={`${a.label || 'Quick expense'}, record ${formatPHP(a.amount)} expense`}
                    accessibilityHint="Hold to edit"
                    style={({ pressed }) => [styles.tile, pressed && styles.tilePressed]}
                  >
                    <View style={styles.tileIcon}>
                      {a.icon ? <CategoryIcon name={a.icon} size={20} color={colors.accentPrimary} /> : <Feather name="zap" size={18} color={colors.textMuted} />}
                    </View>
                    {a.label ? <AppText variant="labelLg" numberOfLines={1}>{a.label}</AppText> : null}
                    <AppText variant="amountXs" color="negative" numberOfLines={1}>{formatPHP(a.amount)}</AppText>
                  </Pressable>
                </Reanimated.View>
              ))}
              <Reanimated.View entering={ZoomIn.delay(60 + actions.length * 35).springify().damping(15)} style={styles.cell}>
                <Pressable
                  onPress={() => edit(null)}
                  accessibilityRole="button"
                  accessibilityLabel="New quick button"
                  style={({ pressed }) => [styles.tile, styles.addTile, pressed && styles.tilePressed]}
                >
                  <Feather name="plus" size={20} color={colors.textSecondary} />
                  <AppText variant="labelSm" color="textSecondary">New</AppText>
                </Pressable>
              </Reanimated.View>
            </ScrollView>
            {actions.length === 0 ? (
              <AppText variant="bodySm" color="textMuted">Add a button for spends you repeat, like coffee or a fare.</AppText>
            ) : null}
          </Reanimated.View>
        ) : null}

        {/* Same spot as the launcher, so the button reads as turning into a close button. */}
        <Pressable
          onPress={() => hide()}
          accessibilityRole="button"
          accessibilityLabel="Close quick expenses"
          style={[styles.launcher, styles.launcherOpen, { bottom }]}
        >
          {open ? launcherIcon('close', colors.textPrimary) : launcherIcon('receipt', colors.accentPrimary)}
          <AppText variant="labelLg">{open ? 'Close' : 'Quick expenses'}</AppText>
        </Pressable>
      </Modal>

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
    </>
  );
}

const useStyles = makeStyles((c) => ({
  launcher: {
    position: 'absolute',
    right: theme.spacing[5],
    height: LAUNCHER,
    paddingHorizontal: theme.spacing[4],
    flexDirection: 'row',
    gap: theme.spacing[2],
    borderRadius: theme.radius.full,
    backgroundColor: c.bgElevated,
    borderWidth: 1,
    borderColor: c.accentBorder,
    alignItems: 'center',
    justifyContent: 'center',
    ...theme.shadows.md,
  },
  launcherIcon: { width: 24, height: 24, alignItems: 'center', justifyContent: 'center' },
  launcherOpen: { borderColor: c.borderStrong },
  pressed: { transform: [{ scale: 0.94 }] },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: c.scrim },
  fill: { flex: 1 },
  panel: {
    position: 'absolute',
    left: theme.spacing[5],
    right: theme.spacing[5],
    gap: theme.spacing[4],
    padding: theme.spacing[4],
    borderRadius: theme.radius.xl,
    backgroundColor: c.bgSurface,
    borderWidth: 1,
    borderColor: c.borderDefault,
    transformOrigin: 'bottom right',
    ...theme.shadows.lg,
  },
  panelHeader: { flexDirection: 'row', justifyContent: 'space-between' },
  gridScroll: { flexGrow: 0, marginHorizontal: -theme.spacing[1] },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: '33.333%', padding: theme.spacing[1] },
  tile: {
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: theme.spacing[1],
    padding: theme.spacing[2],
    borderRadius: theme.radius.lg,
    backgroundColor: c.bgElevated,
    borderWidth: 1,
    borderColor: c.borderDefault,
  },
  tilePressed: { transform: [{ scale: 0.95 }], borderColor: c.accentBorder },
  tileIcon: {
    width: 40,
    height: 40,
    borderRadius: theme.radius.full,
    backgroundColor: c.accentSubtle,
    alignItems: 'center',
    justifyContent: 'center',
  },
  addTile: { borderStyle: 'dashed', backgroundColor: 'transparent' },
}));
