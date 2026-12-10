import React from 'react';
import { View } from 'react-native';
import { api } from '@/api/client';
import { DoctorCard, DoctorListItem } from '@/components/domain';
import { EmptyState, ErrorState, Screen, SkeletonList } from '@/components/ui';
import { useQuery } from '@/state/useQuery';
import { spacing } from '@/theme/tokens';
import { router } from 'expo-router';

export default function Favorites() {
  const q = useQuery(() => api.get<{ items: DoctorListItem[] }>('/favorites'), [], { refetchOnFocus: true });
  return (
    <Screen onRefresh={q.refresh} refreshing={q.refreshing}>
      {q.loading ? <SkeletonList n={3} h={120} />
        : q.error && !q.data ? <ErrorState error={q.error} onRetry={q.reload} />
        : q.data!.items.length === 0 ? <EmptyState icon="heart-outline" title="No saved doctors" message="Tap the heart on a doctor’s profile to save them here." action={{ title: 'Find a doctor', onPress: () => router.push('/(tabs)/search') }} />
        : <View style={{ gap: spacing.md }}>{q.data!.items.map((d) => <DoctorCard key={d.id} d={d} />)}</View>}
    </Screen>
  );
}
