import React, { useState, useEffect, useRef } from 'react';
import { View, TextInput, Pressable } from 'react-native';
import { AppText } from './AppText';
import { theme, makeStyles, useTheme } from '../../theme';
import { maxAvailable } from '../../utils/amountLimits';
import { formatPHP } from '../../utils/currency';

type Props = {
  label: string;
  value: number;
  onChange: (value: number) => void;
  error?: string;
  autoFocus?: boolean;
  /** Shown at the end of the input row, e.g. a Max shortcut. */
  right?: React.ReactNode;
  /** Available money, capped by the amount owed when this is a repayment. */
  maxAmount?: number;
  maxDisabled?: boolean;
};

// Keep the user's decimal text while sending numeric changes to the parent.
export function AmountInput({ label, value, onChange, error, autoFocus, right, maxAmount, maxDisabled }: Props) {
  const styles = useStyles();
  const { colors } = useTheme();
  const [raw, setRaw] = useState(value > 0 ? String(value) : '');
  const lastTypedValue = useRef<number | undefined>(undefined);
  const maximum = maxAvailable(maxAmount ?? 0);
  const disableMax = maxDisabled || maximum <= 0;

  // Resync when `value` changes from outside (e.g. loading a record to edit) —
  // skip right after our own onChange so mid-typing decimals aren't clobbered.
  useEffect(() => {
    if (lastTypedValue.current === value) { lastTypedValue.current = undefined; return; }
    lastTypedValue.current = undefined;
    setRaw(value > 0 ? String(value) : '');
  }, [value]);

  function handleChange(text: string) {
    const cleaned = text.replace(/[^0-9.]/g, '');
    const parts = cleaned.split('.');
    const normalized = parts.length > 2 ? `${parts[0]}.${parts.slice(1).join('')}` : cleaned;
    setRaw(normalized);
    const num = parseFloat(normalized);
    const next = isNaN(num) ? 0 : num;
    lastTypedValue.current = next;
    onChange(next);
  }

  return (
    <View style={styles.wrapper}>
      <AppText variant="labelSm" color="textMuted" style={styles.label}>
        {label.toUpperCase()}
      </AppText>
      <View style={[styles.inputRow, error ? styles.inputError : null]}>
        <AppText variant="amountLg" color="textMuted" style={styles.symbol}>
          ₱
        </AppText>
        <TextInput
          value={raw}
          onChangeText={handleChange}
          placeholder="0.00"
          placeholderTextColor={colors.textMuted}
          keyboardType="decimal-pad"
          autoFocus={autoFocus}
          style={styles.input}
        />
        {maxAmount !== undefined ? (
          <Pressable
            onPress={() => { lastTypedValue.current = undefined; setRaw(String(maximum)); onChange(maximum); }}
            disabled={disableMax}
            accessibilityRole="button"
            accessibilityLabel={`Use maximum ${label.toLowerCase()}, ${formatPHP(maximum)}`}
            accessibilityState={{ disabled: !!disableMax }}
            style={({ pressed }) => [styles.maxButton, disableMax && styles.maxDisabled, pressed && styles.maxPressed]}
          >
            <AppText variant="labelLg" color="accentPrimary" style={styles.maxText}>Max</AppText>
          </Pressable>
        ) : null}
        {right}
      </View>
      {error ? (
        <AppText variant="bodySm" color="negative">
          {error}
        </AppText>
      ) : null}
    </View>
  );
}

const useStyles = makeStyles((c) => ({
  wrapper: { gap: theme.spacing[2], alignItems: 'center' },
  label: { letterSpacing: 1.2 },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'stretch',
    paddingVertical: theme.spacing[3],
    borderBottomWidth: 1,
    borderBottomColor: c.borderDefault,
  },
  inputError: { borderBottomColor: c.negative },
  symbol: { marginRight: theme.spacing[2] },
  maxButton: { minWidth: 48, minHeight: 44, marginLeft: theme.spacing[2], alignItems: 'center', justifyContent: 'center' },
  maxText: { textDecorationLine: 'underline' },
  maxDisabled: { opacity: 0.4 },
  maxPressed: { opacity: 0.7 },
  input: {
    flexShrink: 1,
    minWidth: 120,
    color: c.textPrimary,
    ...theme.typography.amountXl,
    textAlign: 'center',
  },
}));
