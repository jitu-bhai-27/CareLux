import { router } from 'expo-router';
import React, { useState } from 'react';
import { Linking } from 'react-native';
import { Banner, Button, Card, Input, Screen, Text } from '@/components/ui';
import { isPin } from '@/lib/validate';
import { useLocationCtx } from '@/state/location';
import { spacing } from '@/theme/tokens';

export default function LocationScreen() {
  const { place, permission, useGps, setPin, clear } = useLocationCtx();
  const [pin, setPinText] = useState(place?.source === 'manual' ? place.pin ?? '' : '');
  const [error, setError] = useState<string | null>(null);

  const gps = async () => {
    setError(null);
    const r = await useGps();
    if (r === 'ok') router.back();
    else if (r === 'denied') setError('Location permission was not granted. You can enter a PIN code instead, or allow location in your phone settings.');
    else setError('Could not get your location. Try again, or enter a PIN code.');
  };

  const save = async () => {
    if (!isPin(pin)) return setError('PIN code must be 6 digits');
    await setPin(pin.trim());
    router.back();
  };

  return (
    <Screen keyboard>
      <Text color="secondary" style={{ marginBottom: spacing.lg }}>Your location lets us sort doctors from nearest to farthest and check whether they visit your area. It is optional. You can always search without it.</Text>
      {place ? <Card style={{ marginBottom: spacing.lg }}><Text variant="label" color="secondary">Current</Text><Text variant="bodyStrong">{place.label}</Text></Card> : null}
      <Button title="Use my current location" icon="locate" onPress={gps} />
      {permission === 'denied' ? <Button title="Open phone settings" variant="tertiary" onPress={() => Linking.openSettings()} style={{ marginTop: spacing.sm }} /> : null}
      <Text variant="heading" style={{ marginTop: spacing.xl, marginBottom: spacing.md }}>Or enter a PIN code</Text>
      <Input label="PIN code" value={pin} onChangeText={(v) => { setPinText(v.replace(/\D/g, '').slice(0, 6)); setError(null); }} keyboardType="number-pad" maxLength={6} />
      <Button title="Use this PIN code" variant="secondary" onPress={save} disabled={pin.length !== 6} />
      {error ? <Banner tone="warning" message={error} /> : null}
      {place ? <Button title="Clear location" variant="tertiary" onPress={async () => { await clear(); router.back(); }} style={{ marginTop: spacing.md }} /> : null}
    </Screen>
  );
}
