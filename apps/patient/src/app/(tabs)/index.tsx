import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import React from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { api } from '@/api/client';
import { AppointmentCard, BookingListItem, DoctorCard, DoctorListItem, EmergencyStrip } from '@/components/domain';
import { LocationBar } from '@/components/LocationBar';
import { TabHeader } from '@/components/TabHeader';
import { Card, Chip, ErrorState, Screen, SectionTitle, SkeletonList, Text } from '@/components/ui';
import { useAuth } from '@/state/auth';
import { useLocationCtx } from '@/state/location';
import { useQuery } from '@/state/useQuery';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';

const QUICK = ['General Physician', 'Pediatrician', 'Cardiologist', 'Dermatologist', 'Geriatrician', 'Endocrinologist'];

export default function Home() {
  const t = useTheme();
  const { profile } = useAuth();
  const { place } = useLocationCtx();
  const first = (profile?.full_name ?? '').split(' ')[0];

  const upcoming = useQuery(() => api.get<{ items: BookingListItem[] }>('/bookings?filter=upcoming&limit=3'), [], { refetchOnFocus: true });
  const notes = useQuery(() => api.get<{ unread: number }>('/notifications?limit=1'), [], { refetchOnFocus: true });
  const specs = useQuery(() => api.get<{ items: { id: number; name: string }[] }>('/catalog/specialties'), []);
  const qs = place?.lat !== undefined ? `&lat=${place.lat}&lng=${place.lng}` : '';
  const pin = place?.pin ? `&pin_code=${place.pin}` : '';
  const near = useQuery(() => api.get<{ items: DoctorListItem[] }>(`/doctors?limit=4${qs}${pin}`), [place?.lat, place?.lng, place?.pin]);

  const refreshing = upcoming.refreshing || near.refreshing;
  const refreshAll = () => { upcoming.refresh(); near.refresh(); notes.refresh(); };
  const specId = (name: string) => specs.data?.items.find((s) => s.name === name)?.id;

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <TabHeader title={first ? `Hello, ${first}` : 'Hello'} subtitle="How can we help today?" unreadNotifications={notes.data?.unread} />
      <Screen onRefresh={refreshAll} refreshing={refreshing}>
        <View style={{ gap: spacing.md }}>
          <LocationBar />
          <EmergencyStrip />
          <Pressable accessibilityRole="button" accessibilityLabel="Describe your problem to find the right doctor" onPress={() => router.push('/describe')}
            style={{ backgroundColor: t.primary, borderRadius: radius.lg, padding: spacing.lg, flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 80 }}>
            <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: 'rgba(255,255,255,0.2)', alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name="chatbox-ellipses" size={26} color={t.onPrimary} />
            </View>
            <View style={{ flex: 1 }}>
              <Text variant="bodyStrong" color="onPrimary">Describe your problem</Text>
              <Text variant="caption" color="onPrimary">We will suggest the right kind of doctor.</Text>
            </View>
            <Ionicons name="arrow-forward" size={22} color={t.onPrimary} />
          </Pressable>
        </View>

        <SectionTitle>Find a doctor</SectionTitle>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }} style={{ marginHorizontal: -spacing.lg }} contentInset={{ left: spacing.lg, right: spacing.lg }}>
          <View style={{ width: spacing.lg - spacing.sm }} />
          {QUICK.map((n) => (
            <Chip key={n} label={n} onPress={() => { const id = specId(n); router.push({ pathname: '/search', params: id ? { specialty_id: String(id), label: n } : { q: n } }); }} />
          ))}
          <View style={{ width: spacing.lg }} />
        </ScrollView>

        <SectionTitle action={upcoming.data?.items.length ? { label: 'See all', onPress: () => router.push('/appointments') } : undefined}>Upcoming</SectionTitle>
        {upcoming.loading ? <SkeletonList n={1} h={120} />
          : upcoming.error && !upcoming.data ? <ErrorState error={upcoming.error} onRetry={upcoming.reload} />
          : upcoming.data!.items.length === 0 ? (
            <Card><Text color="secondary">No upcoming visits. Find a doctor to request a home visit or consultation.</Text></Card>
          ) : upcoming.data!.items.map((b) => <AppointmentCard key={b.id} b={b} />)}

        <SectionTitle action={{ label: 'See all', onPress: () => router.push('/search') }}>{place?.lat !== undefined ? 'Doctors near you' : 'Top rated doctors'}</SectionTitle>
        {near.loading ? <SkeletonList n={2} h={170} />
          : near.error && !near.data ? <ErrorState error={near.error} onRetry={near.reload} />
          : near.data!.items.length === 0 ? <Card><Text color="secondary">No doctors are listed yet in your area. Check back soon.</Text></Card>
          : near.data!.items.map((d) => <DoctorCard key={d.id} d={d} />)}
      </Screen>
    </View>
  );
}
