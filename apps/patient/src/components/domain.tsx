import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import React from 'react';
import { Pressable, View } from 'react-native';
import { Avatar, Card, Pill, StatusChip, Stars, Text } from '@/components/ui';
import { doctorTitle, formatDateTime, km, rupees } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';

export interface DoctorListItem {
  id: string; full_name: string; photo_url?: string | null; specialty: string; years_experience?: number | null;
  rating_avg: string | number; rating_count: number; clinic_name?: string | null;
  home_visit_fee?: number | null; consultation_fee?: number | null; distance_km?: number | null;
  availability: 'open' | 'closed' | 'not_confirmed' | 'unavailable'; serves_your_location?: boolean | null;
  home_visit_available?: boolean; languages?: string[];
}

export function AvailabilityPill({ a }: { a: DoctorListItem['availability'] }) {
  if (a === 'open') return <Pill label="Open now" tone="success" icon="checkmark-circle" />;
  if (a === 'closed') return <Pill label="Closed now" tone="danger" icon="moon" />;
  if (a === 'unavailable') return <Pill label="Not available" tone="danger" icon="close-circle" />;
  return <Pill label="Availability not confirmed" tone="warning" icon="help-circle" />;
}

export function DoctorCard({ d }: { d: DoctorListItem }) {
  const t = useTheme();
  const name = doctorTitle(d.full_name);
  return (
    <Card onPress={() => router.push({ pathname: '/doctor/[id]', params: { id: d.id } })} accessibilityLabel={`${name}, ${d.specialty}`} style={{ marginBottom: spacing.md }}>
      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        <Avatar name={d.full_name} uri={d.photo_url} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="bodyStrong">{name}</Text>
          <Text variant="caption" color="secondary">{d.specialty}{d.years_experience ? ` · ${d.years_experience} yrs` : ''}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: 2, flexWrap: 'wrap' }}>
            <Stars value={Number(d.rating_avg)} count={d.rating_count} />
            {d.distance_km !== null && d.distance_km !== undefined ? (
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 2 }}>
                <Ionicons name="location-outline" size={14} color={t.textSecondary} />
                <Text variant="caption" color="secondary" accessibilityLabel={`Clinic is ${km(d.distance_km)} away`}>{km(d.distance_km)} to clinic</Text>
              </View>
            ) : null}
          </View>
        </View>
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md, alignItems: 'center' }}>
        <AvailabilityPill a={d.availability} />
        {d.serves_your_location === true ? <Pill label="Visits your area" tone="success" icon="home" /> : null}
        {d.serves_your_location === false ? <Pill label="May not visit your area" tone="warning" icon="alert-circle" /> : null}
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: spacing.md, alignItems: 'flex-end' }}>
        <View>
          <Text variant="caption" color="secondary">Home visit</Text>
          <Text variant="bodyStrong">{d.home_visit_available === false ? 'Not offered' : rupees(d.home_visit_fee)}</Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text variant="caption" color="secondary">Consultation</Text>
          <Text variant="bodyStrong">{rupees(d.consultation_fee)}</Text>
        </View>
      </View>
    </Card>
  );
}

export interface BookingListItem {
  id: string; status: string; service_type: string; scheduled_at: string | null; is_immediate: boolean;
  doctor_id: string; doctor_name: string; doctor_photo?: string | null; specialty: string; fee_snapshot: any; visit_id?: string | null;
}

export const SERVICE_LABEL: Record<string, string> = { home_visit: 'Home visit', consultation: 'Consultation', followup: 'Follow-up' };

export function AppointmentCard({ b }: { b: BookingListItem }) {
  const name = doctorTitle(b.doctor_name);
  return (
    <Card onPress={() => router.push({ pathname: '/booking/[id]', params: { id: b.id } })} accessibilityLabel={`${SERVICE_LABEL[b.service_type]} with ${name}`} style={{ marginBottom: spacing.md }}>
      <View style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }}>
        <Avatar name={b.doctor_name} uri={b.doctor_photo} dim={48} />
        <View style={{ flex: 1 }}>
          <Text variant="bodyStrong">{name}</Text>
          <Text variant="caption" color="secondary">{b.specialty} · {SERVICE_LABEL[b.service_type] ?? b.service_type}</Text>
        </View>
      </View>
      <View style={{ marginTop: spacing.md, gap: spacing.sm }}>
        <Text variant="label">{b.is_immediate ? 'As soon as possible' : formatDateTime(b.scheduled_at)}</Text>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
          <StatusChip status={b.status} />
          <Text variant="caption" color="secondary">{rupees(b.fee_snapshot?.amount_paise)} · pay doctor directly</Text>
        </View>
      </View>
    </Card>
  );
}

export function EmergencyStrip() {
  const t = useTheme();
  return (
    <Pressable accessibilityRole="button" accessibilityLabel="Emergency help. Open emergency guidance." onPress={() => router.push('/emergency')}
      style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md, backgroundColor: t.dangerSoft, borderRadius: 12, padding: spacing.md, minHeight: 56 }}>
      <Ionicons name="medkit" size={24} color={t.danger} />
      <View style={{ flex: 1 }}>
        <Text variant="bodyStrong" style={{ color: t.danger }}>Emergency?</Text>
        <Text variant="caption">Severe chest pain, trouble breathing, stroke signs: call 112 now.</Text>
      </View>
      <Ionicons name="chevron-forward" size={20} color={t.danger} />
    </Pressable>
  );
}
