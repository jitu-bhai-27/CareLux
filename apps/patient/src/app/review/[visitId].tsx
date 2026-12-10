import { router, useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { View } from 'react-native';
import { api } from '@/api/client';
import { Banner, Button, Input, Screen, StarInput, Text } from '@/components/ui';
import { spacing } from '@/theme/tokens';

const DIMS = [['communication', 'Communication'], ['punctuality', 'Punctuality'], ['professionalism', 'Professionalism'], ['clarity', 'Clarity of explanation'], ['visit_experience', 'Visit experience']] as const;

export default function Review() {
  const { visitId } = useLocalSearchParams<{ visitId: string }>();
  const [rating, setRating] = useState(0);
  const [dims, setDims] = useState<Record<string, number>>({});
  const [body, setBody] = useState('');
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (!rating) return setError('Choose an overall rating');
    setError(null);
    try {
      await api.post(`/visits/${visitId}/review`, { rating, ...dims, body: body.trim() || undefined });
      router.back();
    } catch (e: any) {
      setError(e.code === 'already_reviewed' ? 'You have already rated this visit.' : e.message);
    }
  };

  return (
    <Screen keyboard footer={<Button title="Submit review" onPress={submit} />}>
      <Text color="secondary" style={{ marginBottom: spacing.lg }}>Your review helps other patients. It is shown with your first name and last initial, and marked as a verified visit.</Text>
      <Text variant="heading">Overall</Text>
      <StarInput label="Overall rating" value={rating} onChange={setRating} />
      <View style={{ marginTop: spacing.lg, gap: spacing.md }}>
        <Text variant="heading">More detail (optional)</Text>
        {DIMS.map(([k, label]) => (
          <View key={k}>
            <Text variant="label" color="secondary">{label}</Text>
            <StarInput label={label} value={dims[k] ?? 0} onChange={(n) => setDims((d) => ({ ...d, [k]: n }))} />
          </View>
        ))}
      </View>
      <View style={{ marginTop: spacing.lg }}>
        <Input label="Write a review (optional)" value={body} onChangeText={setBody} multiline numberOfLines={4} textAlignVertical="top" maxLength={1000} style={{ minHeight: 96 }}
          hint="Please do not include medical details, phone numbers or addresses." />
      </View>
      {error ? <Banner tone="danger" message={error} /> : null}
    </Screen>
  );
}
