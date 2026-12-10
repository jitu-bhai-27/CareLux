import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { TextInput, View } from 'react-native';
import { api } from '@/api/client';
import { TabHeader } from '@/components/TabHeader';
import { Card, EmptyState, ErrorState, Pill, Screen, SkeletonList, Text } from '@/components/ui';
import { doctorTitle, formatDate } from '@/lib/format';
import { useQuery } from '@/state/useQuery';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, size, spacing } from '@/theme/tokens';

interface Item {
  id: string; completed_at: string | null; doctor_name: string; specialty: string; state: 'final' | 'amended'; version: number;
  assessment: string | null; prescription_items: number; reviewed: boolean;
}

export default function Records() {
  const t = useTheme();
  const [text, setText] = useState('');
  const [term, setTerm] = useState('');
  useEffect(() => { const id = setTimeout(() => setTerm(text.trim()), 350); return () => clearTimeout(id); }, [text]);
  const q = useQuery(() => api.get<{ items: Item[]; total: number }>(`/visits?limit=50${term ? `&q=${encodeURIComponent(term)}` : ''}`), [term], { refetchOnFocus: true });

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <TabHeader title="Medical history" />
      <Screen onRefresh={q.refresh} refreshing={q.refreshing}>
        <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: t.surface, borderRadius: radius.md, borderWidth: 1.5, borderColor: t.border, paddingHorizontal: spacing.md, minHeight: size.inputH, marginBottom: spacing.lg }}>
          <Ionicons name="search" size={20} color={t.textSecondary} />
          <TextInput accessibilityLabel="Search your records" value={text} onChangeText={setText} placeholder="Search doctor, diagnosis or medicine" placeholderTextColor={t.textDisabled}
            style={{ flex: 1, color: t.textPrimary, fontSize: 16, paddingHorizontal: spacing.sm, minHeight: size.inputH }} />
        </View>
        {q.loading ? <SkeletonList n={3} h={120} />
          : q.error && !q.data ? <ErrorState error={q.error} onRetry={q.reload} />
          : q.data!.items.length === 0 ? (
            <EmptyState icon="document-text-outline" title={term ? 'No matching records' : 'No records yet'} message={term ? 'Try a different word.' : 'Reports and prescriptions appear here after your doctor finalises a visit.'} />
          ) : (
            <View style={{ gap: spacing.md }}>
              {q.data!.items.map((v) => (
                <Card key={v.id} onPress={() => router.push({ pathname: '/visit/[id]', params: { id: v.id } })} accessibilityLabel={`Visit report, ${doctorTitle(v.doctor_name)}, ${formatDate(v.completed_at)}`}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
                    <Text variant="bodyStrong" style={{ flex: 1 }}>{doctorTitle(v.doctor_name)}</Text>
                    <Text variant="caption" color="secondary">{formatDate(v.completed_at)}</Text>
                  </View>
                  <Text variant="caption" color="secondary">{v.specialty}</Text>
                  {v.assessment ? <Text style={{ marginTop: spacing.sm }}>{v.assessment}</Text> : null}
                  <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md, flexWrap: 'wrap' }}>
                    {v.prescription_items > 0 ? <Pill label={`${v.prescription_items} medicine${v.prescription_items > 1 ? 's' : ''}`} tone="info" icon="medical" /> : null}
                    {v.state === 'amended' ? <Pill label={`Amended (v${v.version})`} tone="warning" icon="create" /> : null}
                    {!v.reviewed ? <Pill label="Rate this visit" tone="success" icon="star" /> : null}
                  </View>
                </Card>
              ))}
            </View>
          )}
      </Screen>
    </View>
  );
}
