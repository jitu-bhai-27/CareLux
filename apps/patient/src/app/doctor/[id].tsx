import { Ionicons } from '@expo/vector-icons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { View } from 'react-native';
import { api } from '@/api/client';
import { AvailabilityPill } from '@/components/domain';
import { Avatar, Button, Card, ErrorState, IconButton, Pill, Screen, SectionTitle, Skeleton, Stars, Text } from '@/components/ui';
import { doctorTitle, rupees, weekdayName, formatDate } from '@/lib/format';
import { useQuery } from '@/state/useQuery';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';

interface Doctor {
  id: string; platform_doctor_id: string; full_name: string; photo_url: string | null; bio: string | null; years_experience: number | null;
  languages: string[]; specialty: string; clinic_name: string | null; clinic_address: string | null; home_visit_available: boolean; accepting_bookings: boolean;
  rating_avg: string; rating_count: number; qualification: string; registration_number: string; registration_council: string;
  consultation_fee: number | null; home_visit_fee: number | null; followup_fee: number | null; extra_charges_note: string | null;
  availability: 'open' | 'closed' | 'not_confirmed'; is_favorite: boolean;
  schedule: { weekday: number; start_time: string; end_time: string }[]; service_areas: { city: string; pin_code: string; radius_km: string }[];
  rating_distribution: Record<string, number>;
}
interface Review { id: string; rating: number; body: string | null; doctor_reply: string | null; created_at: string; reviewer: string }

export default function DoctorProfile() {
  const t = useTheme();
  const { id } = useLocalSearchParams<{ id: string }>();
  const q = useQuery(() => api.get<Doctor>(`/doctors/${id}`), [id]);
  const reviews = useQuery(() => api.get<{ items: Review[]; total: number }>(`/doctors/${id}/reviews?limit=5`), [id]);
  const [fav, setFav] = useState<boolean | null>(null);
  const d = q.data;
  const isFav = fav ?? d?.is_favorite ?? false;

  const toggleFav = async () => {
    const next = !isFav;
    setFav(next);
    try { await (next ? api.put(`/favorites/${id}`) : api.del(`/favorites/${id}`)); } catch { setFav(!next); }
  };

  const openChat = async () => {
    try {
      const r = await api.post<{ id: string }>('/conversations', { doctor_id: id });
      router.push({ pathname: '/chats/[id]', params: { id: r.id } });
    } catch { /* surfaced by chat screen on retry */ }
  };

  if (q.loading) return <Screen><Stack.Screen options={{ title: '' }} /><Skeleton h={140} /><Skeleton h={100} /><Skeleton h={160} /></Screen>;
  if (q.error || !d) return <Screen><ErrorState error={q.error ?? { message: 'Doctor not found or no longer listed.' }} onRetry={q.reload} /></Screen>;

  const name = doctorTitle(d.full_name);
  const canBook = d.accepting_bookings;
  const dist = d.rating_distribution;
  const maxDist = Math.max(1, ...Object.values(dist));
  // Group schedule rows by weekday for display (Mon-first).
  const days = [1, 2, 3, 4, 5, 6, 0].map((w) => ({ w, rows: d.schedule.filter((s) => s.weekday === w) }));

  return (
    <Screen
      footer={
        <View style={{ gap: spacing.sm }}>
          {!canBook ? <Text variant="caption" color="warning" style={{ textAlign: 'center' }}>This doctor is not taking new requests right now.</Text> : null}
          <View style={{ flexDirection: 'row', gap: spacing.md }}>
            <Button title="Message" icon="chatbubble-outline" variant="secondary" style={{ flex: 1 }} onPress={openChat} />
            <Button title="Book a visit" style={{ flex: 2 }} disabled={!canBook} onPress={() => router.push({ pathname: '/book/[doctorId]', params: { doctorId: d.id } })} />
          </View>
        </View>
      }
    >
      <Stack.Screen options={{ title: '', headerRight: () => <IconButton icon={isFav ? 'heart' : 'heart-outline'} label={isFav ? 'Remove from saved doctors' : 'Save doctor'} onPress={toggleFav} /> }} />

      <View style={{ alignItems: 'center', gap: spacing.sm, marginBottom: spacing.lg }}>
        <Avatar name={d.full_name} uri={d.photo_url} dim={96} />
        <Text variant="title" style={{ textAlign: 'center' }}>{name}</Text>
        <Text color="secondary" style={{ textAlign: 'center' }}>{d.qualification} · {d.specialty}</Text>
        <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap', justifyContent: 'center' }}>
          <Pill label="Registration verified" tone="success" icon="shield-checkmark" />
          <AvailabilityPill a={d.availability} />
        </View>
        <Stars value={Number(d.rating_avg)} count={d.rating_count} dim={18} />
      </View>

      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
          <Stat label="Experience" value={d.years_experience ? `${d.years_experience} yrs` : '—'} />
          <Stat label="Reviews" value={String(d.rating_count)} />
          <Stat label="Languages" value={String(d.languages.length || '—')} />
        </View>
      </Card>

      {d.bio ? <><SectionTitle>About</SectionTitle><Text>{d.bio}</Text></> : null}

      <SectionTitle>Fees</SectionTitle>
      <Card style={{ gap: spacing.md }}>
        <FeeRow label="Home visit" value={d.home_visit_available ? rupees(d.home_visit_fee) : 'Not offered'} />
        <FeeRow label="Consultation" value={rupees(d.consultation_fee)} />
        <FeeRow label="Follow-up" value={d.followup_fee ? rupees(d.followup_fee) : 'Not offered'} />
        {d.extra_charges_note ? (
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <Ionicons name="information-circle-outline" size={18} color={t.textSecondary} />
            <Text variant="caption" color="secondary" style={{ flex: 1 }}>Extra charges may apply: {d.extra_charges_note}</Text>
          </View>
        ) : null}
        <Text variant="caption" color="secondary">You pay the doctor directly after the visit. CareLux does not take payment.</Text>
      </Card>

      <SectionTitle>Practice</SectionTitle>
      <Card style={{ gap: spacing.sm }}>
        {d.clinic_name ? <Text variant="bodyStrong">{d.clinic_name}</Text> : null}
        {d.clinic_address ? <Text color="secondary">{d.clinic_address}</Text> : <Text color="secondary">Clinic address not listed.</Text>}
        {d.languages.length ? <Text variant="caption" color="secondary">Speaks {d.languages.join(', ')}</Text> : null}
        <Text variant="caption" color="secondary">Home visits {d.home_visit_available ? 'cover' : 'are not offered. Service area (for reference):'} {d.service_areas.map((a) => `${a.city} ${a.pin_code}`).join(', ') || 'no areas listed'}</Text>
      </Card>

      <SectionTitle>Working hours</SectionTitle>
      <Card style={{ gap: spacing.xs }}>
        {d.schedule.length === 0 ? <Text color="secondary">The doctor has not set working hours yet. Availability is not confirmed.</Text>
          : days.map(({ w, rows }) => (
            <View key={w} style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text color="secondary">{weekdayName(w)}</Text>
              <Text>{rows.length ? rows.map((r) => `${r.start_time}–${r.end_time.slice(0, 5)}`).join(', ') : 'Closed'}</Text>
            </View>
          ))}
      </Card>

      <SectionTitle>Registration</SectionTitle>
      <Card>
        <Text>{d.registration_number}</Text>
        <Text variant="caption" color="secondary">{d.registration_council} · CareLux ID {d.platform_doctor_id}</Text>
      </Card>

      <SectionTitle>Ratings</SectionTitle>
      {d.rating_count === 0 ? <Card><Text color="secondary">No reviews yet. Only patients who completed a visit can review.</Text></Card> : (
        <Card style={{ gap: spacing.sm }}>
          {[5, 4, 3, 2, 1].map((n) => (
            <View key={n} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <Text variant="caption" style={{ width: 14 }}>{n}</Text>
              <View style={{ flex: 1, height: 8, borderRadius: 4, backgroundColor: t.border, overflow: 'hidden' }}>
                <View style={{ width: `${((dist[String(n)] ?? 0) / maxDist) * 100}%`, height: 8, backgroundColor: t.warning, borderRadius: radius.pill }} />
              </View>
              <Text variant="caption" color="secondary" style={{ width: 28, textAlign: 'right' }}>{dist[String(n)] ?? 0}</Text>
            </View>
          ))}
        </Card>
      )}
      {reviews.data?.items.map((r) => (
        <Card key={r.id} style={{ marginTop: spacing.md, gap: spacing.xs }}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <Text variant="bodyStrong">{r.reviewer}</Text>
            <Text variant="caption" color="secondary">{formatDate(r.created_at)}</Text>
          </View>
          <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}>
            <Stars value={r.rating} />
            <Pill label="Verified visit" tone="success" icon="checkmark-circle" />
          </View>
          {r.body ? <Text>{r.body}</Text> : null}
          {r.doctor_reply ? <View style={{ backgroundColor: t.surfaceAlt, borderRadius: radius.md, padding: spacing.md, marginTop: spacing.xs }}><Text variant="caption" color="secondary">Reply from doctor</Text><Text>{r.doctor_reply}</Text></View> : null}
        </Card>
      ))}
      <Text variant="caption" color="secondary" style={{ marginTop: spacing.lg }}>CareLux messaging and visits are not for emergencies. In an emergency call 112.</Text>
    </Screen>
  );
}

const Stat = ({ label, value }: { label: string; value: string }) => (
  <View style={{ alignItems: 'center' }}><Text variant="heading">{value}</Text><Text variant="caption" color="secondary">{label}</Text></View>
);
const FeeRow = ({ label, value }: { label: string; value: string }) => (
  <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md }}><Text color="secondary">{label}</Text><Text variant="bodyStrong">{value}</Text></View>
);
