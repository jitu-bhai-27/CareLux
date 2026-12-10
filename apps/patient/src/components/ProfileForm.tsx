import React, { useState } from 'react';
import { View } from 'react-native';
import { Button, Chip, Input, Screen, Text } from '@/components/ui';
import { api } from '@/api/client';
import { isPin, nameOk, validDob } from '@/lib/validate';
import { Profile, useAuth } from '@/state/auth';
import { spacing } from '@/theme/tokens';

const GENDERS = [['female', 'Female'], ['male', 'Male'], ['other', 'Other'], ['prefer_not_to_say', 'Prefer not to say']] as const;

/** Shared by first-time onboarding and Edit profile. */
export function ProfileForm({ initial, submitLabel, onDone, intro }: { initial?: Profile | null; submitLabel: string; onDone?: () => void; intro?: string }) {
  const { reloadProfile } = useAuth();
  const a = initial?.default_address ?? {};
  const [name, setName] = useState(initial?.full_name ?? '');
  const [dob, setDob] = useState(initial?.date_of_birth ? String(initial.date_of_birth).slice(0, 10) : '');
  const [gender, setGender] = useState<string | null>(initial?.gender ?? null);
  const [line1, setLine1] = useState<string>(a.line1 ?? '');
  const [city, setCity] = useState<string>(a.city ?? 'New Delhi');
  const [pin, setPin] = useState<string>(a.pin_code ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!nameOk(name)) e.name = 'Enter your full name';
    if (dob && !validDob(dob)) e.dob = 'Use the format YYYY-MM-DD, for example 1990-04-02';
    const hasAddr = line1.trim() || pin.trim();
    if (hasAddr) {
      if (line1.trim().length < 3) e.line1 = 'Enter your house / street address';
      if (!isPin(pin)) e.pin = 'PIN code must be 6 digits';
      if (city.trim().length < 2) e.city = 'Enter your city';
    }
    setErrors(e);
    setFormError(null);
    if (Object.keys(e).length) return;
    try {
      await api.put('/me', {
        full_name: name.trim(),
        date_of_birth: dob || undefined,
        gender: gender ?? undefined,
        default_address: hasAddr ? { line1: line1.trim(), city: city.trim(), pin_code: pin.trim() } : undefined,
      });
      await reloadProfile();
      onDone?.();
    } catch (err: any) {
      setFormError(err.message);
    }
  };

  return (
    <Screen keyboard footer={<Button title={submitLabel} onPress={submit} />}>
      {intro ? <Text color="secondary" style={{ marginBottom: spacing.xl }}>{intro}</Text> : null}
      <Input label="Full name" value={name} onChangeText={setName} autoCapitalize="words" autoComplete="name" textContentType="name" error={errors.name} />
      <Input label="Date of birth (optional)" value={dob} onChangeText={setDob} placeholder="YYYY-MM-DD" keyboardType="numbers-and-punctuation" maxLength={10} error={errors.dob} />
      <Text variant="label" color="secondary" style={{ marginBottom: spacing.xs }}>Gender (optional)</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.xl }}>
        {GENDERS.map(([v, l]) => <Chip key={v} label={l} selected={gender === v} onPress={() => setGender(gender === v ? null : v)} />)}
      </View>
      <Text variant="heading" style={{ marginBottom: spacing.xs }}>Home address</Text>
      <Text variant="caption" color="secondary" style={{ marginBottom: spacing.md }}>Used to pre-fill visit requests. Only the doctor you book can see it.</Text>
      <Input label="House / street" value={line1} onChangeText={setLine1} autoComplete="street-address" error={errors.line1} />
      <Input label="City" value={city} onChangeText={setCity} error={errors.city} />
      <Input label="PIN code" value={pin} onChangeText={(v) => setPin(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" maxLength={6} error={errors.pin} />
      {formError ? <Text color="danger" accessibilityLiveRegion="polite">{formError}</Text> : null}
    </Screen>
  );
}
