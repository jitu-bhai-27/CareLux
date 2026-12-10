import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import React from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Text } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';

const POINTS = [
  { icon: 'shield-checkmark', text: 'Doctors verified against their medical registration' },
  { icon: 'home', text: 'Request a home visit or a consultation' },
  { icon: 'document-text', text: 'Keep every visit report and prescription in one place' },
] as const;

export default function Welcome() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ flex: 1, backgroundColor: t.bg, paddingHorizontal: spacing.xl, paddingTop: insets.top + spacing.xxl, paddingBottom: Math.max(insets.bottom, spacing.xl) }}>
      <View style={{ flex: 1, justifyContent: 'center', gap: spacing.xl }}>
        <View style={{ width: 72, height: 72, borderRadius: radius.xl, backgroundColor: t.primary, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="medkit" size={40} color={t.onPrimary} />
        </View>
        <View style={{ gap: spacing.sm }}>
          <Text variant="display" accessibilityRole="header">CareLux</Text>
          <Text variant="heading" color="secondary">Trusted doctors, at your door.</Text>
        </View>
        <View style={{ gap: spacing.lg }}>
          {POINTS.map((p) => (
            <View key={p.text} style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }}>
              <View style={{ width: 40, height: 40, borderRadius: 20, backgroundColor: t.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                <Ionicons name={p.icon} size={20} color={t.primary} />
              </View>
              <Text style={{ flex: 1 }}>{p.text}</Text>
            </View>
          ))}
        </View>
      </View>
      <View style={{ gap: spacing.md }}>
        <Button title="Continue with phone number" icon="call" onPress={() => router.push('/phone')} />
        <Text variant="caption" color="secondary" style={{ textAlign: 'center' }}>
          CareLux is not an emergency service. In an emergency call 112.
        </Text>
      </View>
    </View>
  );
}
