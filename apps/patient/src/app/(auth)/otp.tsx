import { useLocalSearchParams } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Pressable } from 'react-native';
import { Banner, Button, Input, Screen, Text } from '@/components/ui';
import { useAuth } from '@/state/auth';
import { spacing } from '@/theme/tokens';

export default function Otp() {
  const { phone, dev } = useLocalSearchParams<{ phone: string; dev?: string }>();
  const { verifyOtp, requestOtp } = useAuth();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(30);
  const [devCode, setDevCode] = useState(dev ?? '');

  useEffect(() => {
    if (cooldown <= 0) return;
    const id = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(id);
  }, [cooldown]);

  const submit = async () => {
    if (!/^\d{6}$/.test(code)) return setError('Enter the 6-digit code');
    setError(null);
    try {
      // On success the auth gate swaps the stack, so no manual navigation is needed here.
      await verifyOtp(phone, code);
    } catch (e: any) {
      setError(e.message);
    }
  };

  const resend = async () => {
    try {
      const r = await requestOtp(phone);
      setDevCode(r.dev_otp ?? '');
      setCooldown(30);
      setError(null);
    } catch (e: any) {
      setError(e.message);
    }
  };

  return (
    <Screen keyboard footer={<Button title="Verify and continue" onPress={submit} disabled={code.length !== 6} />}>
      <Text variant="title" accessibilityRole="header" style={{ marginBottom: spacing.sm }}>Enter the code</Text>
      <Text color="secondary" style={{ marginBottom: spacing.xl }}>Sent to +91 {phone}</Text>
      {devCode ? <Banner tone="info" title="Development build" message={`Your code is ${devCode}. In production it arrives by SMS.`} /> : null}
      <Input
        label="6-digit code" value={code} onChangeText={(v) => { setCode(v.replace(/\D/g, '').slice(0, 6)); setError(null); }}
        keyboardType="number-pad" autoComplete="sms-otp" textContentType="oneTimeCode" maxLength={6} error={error} autoFocus
        style={{ letterSpacing: 8, fontSize: 22 }} onSubmitEditing={submit}
      />
      <Pressable accessibilityRole="button" disabled={cooldown > 0} onPress={resend} style={{ minHeight: 44, justifyContent: 'center' }}>
        <Text color={cooldown > 0 ? 'disabled' : 'primary'} variant="label">{cooldown > 0 ? `Resend code in ${cooldown}s` : 'Resend code'}</Text>
      </Pressable>
    </Screen>
  );
}
