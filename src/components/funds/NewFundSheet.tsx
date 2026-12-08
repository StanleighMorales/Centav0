import React, { useEffect, useState } from 'react';
import { View, Pressable } from 'react-native';
import { Feather } from '@expo/vector-icons';
import { BottomSheet, SheetScrollView as ScrollView } from '../ui/BottomSheet';
import { AppTextInput } from '../ui/AppTextInput';
import { AppText } from '../ui/AppText';
import { Button } from '../ui/Button';
import { fundRepo } from '../../repositories';
import { theme, makeStyles, useTheme } from '../../theme';

export const FUND_ICONS = [
  'coffee', 'dollar-sign', 'home', 'zap', 'shopping-bag', 'gift', 'heart', 'book', 'truck', 'smartphone',
] as const;

/** onSuccess gets the fund's id: a new one, or the existing fund with the same name. */
type Props = { visible: boolean; onClose: () => void; onSuccess: (fundId: string) => void };

export function NewFundSheet({ visible, onClose, onSuccess }: Props) {
  const styles = useStyles();
  const { colors } = useTheme();
  const [name, setName] = useState('');
  const [icon, setIcon] = useState<string>(FUND_ICONS[0]);
  const [error, setError] = useState<string | undefined>();
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!visible) { setName(''); setIcon(FUND_ICONS[0]); setError(undefined); }
  }, [visible]);

  async function handleSave() {
    if (!name.trim()) { setError('Give the fund a name'); return; }
    setSaving(true);
    try {
      const fundId = await fundRepo.create(name.trim(), icon);
      onSuccess(fundId);
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <BottomSheet visible={visible} onClose={onClose} title="New Fund">
      <ScrollView contentContainerStyle={styles.form} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
        <AppText variant="bodySm" color="textMuted">
          A fund is money you set aside. It stays in your account but stops counting toward your Balance.
        </AppText>
        <AppTextInput label="Name" value={name} onChangeText={setName} placeholder="e.g. Coffee, Rent, Home Credit loan" error={error} />
        <View style={styles.icons}>
          {FUND_ICONS.map((i) => (
            <Pressable
              key={i}
              onPress={() => setIcon(i)}
              accessibilityRole="button"
              accessibilityLabel={`Icon ${i}`}
              accessibilityState={{ selected: icon === i }}
              style={[styles.icon, icon === i && styles.iconActive]}
            >
              <Feather name={i} size={18} color={icon === i ? colors.alloc : colors.textSecondary} />
            </Pressable>
          ))}
        </View>
        <Button label="Create Fund" onPress={handleSave} loading={saving} />
        <View style={styles.bottomPad} />
      </ScrollView>
    </BottomSheet>
  );
}

const useStyles = makeStyles((c) => ({
  form: { gap: theme.spacing[5] },
  icons: { flexDirection: 'row', flexWrap: 'wrap', gap: theme.spacing[3] },
  icon: {
    width: 48,
    height: 48,
    borderRadius: theme.radius.md,
    borderWidth: 1,
    borderColor: c.borderDefault,
    backgroundColor: c.bgElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconActive: { borderColor: c.alloc, backgroundColor: c.allocSubtle },
  bottomPad: { height: theme.spacing[5] },
}));
