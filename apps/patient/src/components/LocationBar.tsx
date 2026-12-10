import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import React from 'react';
import { Pressable } from 'react-native';
import { Text } from '@/components/ui';
import { useLocationCtx } from '@/state/location';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';

export function LocationBar() {
  const t = useTheme();
  const { place } = useLocationCtx();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={place ? `Location: ${place.label}. Change location.` : 'Set your location'} onPress={() => router.push('/location')}
      style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44, paddingHorizontal: spacing.md, borderRadius: radius.pill, backgroundColor: t.surface, borderWidth: 1, borderColor: t.border, alignSelf: 'flex-start', maxWidth: '100%' }}>
      <Ionicons name={place ? 'location' : 'location-outline'} size={18} color={t.primary} />
      <Text variant="label" style={{ flexShrink: 1 }}>{place ? place.label : 'Set your location'}</Text>
      <Ionicons name="chevron-down" size={16} color={t.textSecondary} />
    </Pressable>
  );
}
