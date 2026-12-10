import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Linking, View } from 'react-native';
import { Button, Card, Screen, Text } from '@/components/ui';
import { useTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';

const SIGNS = [
  'Severe chest pain or pressure', 'Severe difficulty breathing', 'Signs of a stroke: face drooping, arm weakness, slurred speech',
  'Unconsciousness or not responding', 'Heavy bleeding that will not stop', 'A seizure that does not stop', 'Severe allergic reaction: swelling of face or throat',
  'Thoughts of harming yourself',
];

const dial = (n: string) => Linking.openURL(`tel:${n}`).catch(() => {});

export default function Emergency() {
  const t = useTheme();
  return (
    <Screen footer={<Button title="Call 112 now" icon="call" variant="destructive" onPress={() => dial('112')} />}>
      <View style={{ alignItems: 'center', gap: spacing.sm, marginBottom: spacing.xl }}>
        <Ionicons name="warning" size={48} color={t.danger} />
        <Text variant="title" style={{ textAlign: 'center' }}>Do not wait for a home visit</Text>
        <Text color="secondary" style={{ textAlign: 'center' }}>CareLux visits and messages are not emergency services. If you or someone near you has any of these, call for help now.</Text>
      </View>
      <Card style={{ gap: spacing.md }}>
        {SIGNS.map((s) => (
          <View key={s} style={{ flexDirection: 'row', gap: spacing.md }}>
            <Ionicons name="alert-circle" size={20} color={t.danger} style={{ marginTop: 2 }} />
            <Text style={{ flex: 1 }}>{s}</Text>
          </View>
        ))}
      </Card>
      <View style={{ gap: spacing.md, marginTop: spacing.xl }}>
        <Button title="112 · National emergency number" icon="call-outline" variant="secondary" onPress={() => dial('112')} />
        <Button title="108 · Ambulance" icon="car-outline" variant="secondary" onPress={() => dial('108')} />
        <Button title="14416 · Tele-MANAS mental health helpline" icon="heart-outline" variant="secondary" onPress={() => dial('14416')} />
      </View>
      <Text variant="caption" color="secondary" style={{ marginTop: spacing.lg }}>If it is safe, stay with the person and follow the instructions of the emergency operator.</Text>
    </Screen>
  );
}
