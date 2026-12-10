import { router } from 'expo-router';
import React, { useState } from 'react';
import { View } from 'react-native';
import { api } from '@/api/client';
import { Banner, Button, Card, Input, Screen, SectionTitle, Text } from '@/components/ui';
import { spacing } from '@/theme/tokens';

interface Result {
  emergency: boolean; emergency_message?: string; disclaimer: string;
  suggestions: { specialty_id: number; specialty_name: string; matched: string[] }[];
}

export default function Describe() {
  const [text, setText] = useState('');
  const [res, setRes] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);

  const go = async () => {
    if (text.trim().length < 2) return setError('Tell us a little about the problem');
    setError(null);
    try {
      setRes(await api.post<Result>('/catalog/triage/route', { text }));
    } catch (e: any) { setError(e.message); }
  };

  return (
    <Screen keyboard footer={<Button title="Suggest a doctor type" onPress={go} />}>
      <Text color="secondary" style={{ marginBottom: spacing.lg }}>Describe what is wrong in your own words, in English or Hindi. We will suggest which kind of doctor to look for. This is not a diagnosis.</Text>
      <Input label="What is the problem?" value={text} onChangeText={(v) => { setText(v); setRes(null); }} multiline numberOfLines={4} textAlignVertical="top" maxLength={1000} style={{ minHeight: 96 }} error={error}
        placeholder="For example: fever and cough for three days" />
      {res?.emergency ? (
        <>
          <Banner tone="danger" title="This may be an emergency" message={res.emergency_message ?? 'Call 112 now.'} />
          <Button title="Emergency guidance" variant="destructive" onPress={() => router.push('/emergency')} />
        </>
      ) : res ? (
        <View>
          <SectionTitle>Suggested</SectionTitle>
          {res.suggestions.map((s) => (
            <Card key={s.specialty_id} style={{ marginBottom: spacing.md, gap: spacing.xs }}
              onPress={() => router.push({ pathname: '/search', params: { specialty_id: String(s.specialty_id), label: s.specialty_name } })} accessibilityLabel={`Find ${s.specialty_name}`}>
              <Text variant="bodyStrong">{s.specialty_name}</Text>
              {s.matched.length ? <Text variant="caption" color="secondary">Because: {s.matched.join(', ')}</Text> : <Text variant="caption" color="secondary">A good first visit when you are not sure.</Text>}
              <Text variant="label" color="primary">Find doctors →</Text>
            </Card>
          ))}
          <Text variant="caption" color="secondary">{res.disclaimer}</Text>
        </View>
      ) : null}
    </Screen>
  );
}
