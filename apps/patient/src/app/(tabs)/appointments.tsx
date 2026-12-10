import React, { useState } from 'react';
import { View } from 'react-native';
import { api } from '@/api/client';
import { AppointmentCard, BookingListItem } from '@/components/domain';
import { TabHeader } from '@/components/TabHeader';
import { Chip, EmptyState, ErrorState, Screen, SkeletonList } from '@/components/ui';
import { router } from 'expo-router';
import { useQuery } from '@/state/useQuery';
import { useTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';

export default function Appointments() {
  const t = useTheme();
  const [tab, setTab] = useState<'upcoming' | 'past'>('upcoming');
  const q = useQuery(() => api.get<{ items: BookingListItem[]; total: number }>(`/bookings?filter=${tab}&limit=50`), [tab], { refetchOnFocus: true });

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <TabHeader title="Appointments" />
      <Screen onRefresh={q.refresh} refreshing={q.refreshing}>
        <View style={{ flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.lg }}>
          <Chip label="Upcoming" selected={tab === 'upcoming'} onPress={() => setTab('upcoming')} />
          <Chip label="Past and cancelled" selected={tab === 'past'} onPress={() => setTab('past')} />
        </View>
        {q.loading ? <SkeletonList n={3} h={140} />
          : q.error && !q.data ? <ErrorState error={q.error} onRetry={q.reload} />
          : q.data!.items.length === 0 ? (
            <EmptyState icon="calendar-outline" title={tab === 'upcoming' ? 'No upcoming appointments' : 'No past appointments yet'}
              message={tab === 'upcoming' ? 'Find a doctor and request a visit.' : 'Completed and cancelled visits will appear here.'}
              action={tab === 'upcoming' ? { title: 'Find a doctor', onPress: () => router.push('/search') } : undefined} />
          ) : q.data!.items.map((b) => <AppointmentCard key={b.id} b={b} />)}
      </Screen>
    </View>
  );
}
