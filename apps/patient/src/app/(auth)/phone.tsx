import { router } from 'expo-router';
import React, { useState } from 'react';
import { Button, Input, Screen, Text } from '@/components/ui';
import { normalizePhone } from '@/lib/validate';
import { useAuth } from '@/state/auth';
import { spacing } from '@/theme/tokens';

export default function Phone() {
  const { requestOtp } = useAuth();
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    const n = normalizePhone(phone);
    if (!n) return setError('Enter a valid 10-digit mobile number');
    setError(null);
    try {
      const r = await requestOtp(n);
      router.push({ pathname: '/otp', params: { phone: n, dev: r.dev_otp ?? '' } });
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <Screen keyboard footer={<Button title="Send code" onPress={submit} disabled={phone.length < 10} />}>
      <Text variant="title" accessibilityRole="header" style={{ marginBottom: spacing.sm }}>Your mobile number</Text>
      <Text color="secondary" style={{ marginBottom: spacing.xl }}>We will send a 6-digit code to verify it. Standard SMS rates may apply.</Text>
      <Input
        label="Mobile number" prefix="+91" value={phone} onChangeText={(v) => { setPhone(v.replace(/[^\d\s-]/g, '')); setError(null); }}
        keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" maxLength={13} placeholder="98765 43210" error={error} autoFocus
        returnKeyType="send" onSubmitEditing={submit}
      />
    </Screen>
  );
}
