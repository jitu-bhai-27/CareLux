import { router, useLocalSearchParams } from 'expo-router';
import React, { useState } from 'react';
import { View } from 'react-native';
import { api } from '@/api/client';
import { SERVICE_LABEL } from '@/components/domain';
import { Avatar, Banner, Button, Card, ConfirmDialog, ErrorState, Input, Screen, SectionTitle, SkeletonList, StatusChip, Text } from '@/components/ui';
import { doctorTitle, formatDateTime, rupees } from '@/lib/format';
import { useQuery } from '@/state/useQuery';
import { spacing } from '@/theme/tokens';
import { useTheme } from '@/theme/ThemeProvider';
import { Ionicons } from '@expo/vector-icons';

interface Booking {
  id: string; status: string; service_type: string; is_immediate: boolean; scheduled_at: string | null; visit_address: any; chief_complaint: string;
  fee_snapshot: { amount_paise: number; extra_charges_note: string | null }; dependent_name: string | null;
  doctor_id: string; doctor_name: string; doctor_photo: string | null; specialty: string; clinic_name: string | null; visit_id: string | null;
  history: { status: string; at: string; reason: string | null; by: string }[];
}
const CANCELLABLE = ['requested', 'accepted'];
const NEXT: Record<string, string> = {
  requested: 'Waiting for the doctor to accept. You will get a notification.',
  accepted: 'Confirmed by the doctor.', en_route: 'The doctor is on the way.', arrived: 'The doctor has arrived.',
  in_progress: 'Your visit is in progress.', completed: 'Visit completed.', rejected: 'The doctor could not take this request. You can book another doctor.',
  cancelled_by_patient: 'You cancelled this appointment.', cancelled_by_doctor: 'The doctor cancelled this appointment. You can book another time or doctor.',
  no_show: 'Marked as a no-show.', rescheduled: 'This appointment was rescheduled.',
};

export default function BookingDetail() {
  const t = useTheme();
  const { id, new: isNew } = useLocalSearchParams<{ id: string; new?: string }>();
  const q = useQuery(() => api.get<Booking>(`/bookings/${id}`), [id], { refetchOnFocus: true });
  const [confirm, setConfirm] = useState(false);
  const [reason, setReason] = useState('');
  const [err, setErr] = useState<string | null>(null);

  if (q.loading) return <Screen><SkeletonList n={3} h={120} /></Screen>;
  if (q.error && !q.data) return <Screen><ErrorState error={q.error} onRetry={q.reload} /></Screen>;
  const b = q.data!;
  const addr = b.visit_address ?? {};

  const cancel = async () => {
    try {
      const r = await api.post<Booking>(`/bookings/${id}/cancel`, { reason: reason.trim() || undefined });
      q.setData(() => r);
      setConfirm(false);
      setErr(null);
    } catch (e: any) {
      setConfirm(false);
      setErr(e.message);
      q.reload();
    }
  };

  return (
    <Screen onRefresh={q.refresh} refreshing={q.refreshing}>
      {isNew === '1' && b.status === 'requested' ? (
        <Banner tone="success" icon="checkmark-circle" title="Request sent" message="The doctor will review it shortly. You will be notified when it is accepted. Nothing is charged by CareLux." />
      ) : null}
      {err ? <Banner tone="danger" message={err} /> : null}

      <Card style={{ gap: spacing.md }}>
        <View style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }}>
          <Avatar name={b.doctor_name} uri={b.doctor_photo} dim={52} />
          <View style={{ flex: 1 }}>
            <Text variant="bodyStrong">{doctorTitle(b.doctor_name)}</Text>
            <Text variant="caption" color="secondary">{b.specialty}</Text>
          </View>
        </View>
        <StatusChip status={b.status} />
        <Text color="secondary">{NEXT[b.status]}</Text>
      </Card>

      <SectionTitle>Details</SectionTitle>
      <Card style={{ gap: spacing.md }}>
        <Detail icon="medkit-outline" label="Service" value={SERVICE_LABEL[b.service_type] ?? b.service_type} />
        <Detail icon="time-outline" label="When" value={b.is_immediate ? 'As soon as possible' : formatDateTime(b.scheduled_at)} />
        <Detail icon="person-outline" label="Patient" value={b.dependent_name ?? 'You'} />
        <Detail icon="location-outline" label="Address" value={[addr.line1, addr.landmark, addr.city, addr.pin_code].filter(Boolean).join(', ')} />
        <Detail icon="chatbox-outline" label="Your note" value={b.chief_complaint} />
        <Detail icon="cash-outline" label="Fee (agreed at booking)" value={`${rupees(b.fee_snapshot.amount_paise)} · pay the doctor directly`} />
        {b.fee_snapshot.extra_charges_note ? <Text variant="caption" color="secondary">Extra charges may apply: {b.fee_snapshot.extra_charges_note}</Text> : null}
      </Card>

      <SectionTitle>Timeline</SectionTitle>
      <Card style={{ gap: spacing.md }}>
        {b.history.map((h, i) => (
          <View key={i} style={{ flexDirection: 'row', gap: spacing.md }}>
            <Ionicons name={i === b.history.length - 1 ? 'radio-button-on' : 'ellipse'} size={14} color={t.primary} style={{ marginTop: 5 }} />
            <View style={{ flex: 1 }}>
              <StatusChip status={h.status} />
              <Text variant="caption" color="secondary" style={{ marginTop: 2 }}>{formatDateTime(h.at)} · {h.by === 'you' ? 'by you' : h.by === 'doctor' ? 'by doctor' : 'automatic'}</Text>
              {h.reason ? <Text variant="caption">{h.reason}</Text> : null}
            </View>
          </View>
        ))}
      </Card>

      <View style={{ gap: spacing.md, marginTop: spacing.xl }}>
        {b.visit_id ? <Button title="View visit report" icon="document-text-outline" onPress={() => router.push({ pathname: '/visit/[id]', params: { id: b.visit_id! } })} /> : null}
        <Button title="Message doctor" icon="chatbubble-outline" variant="secondary" onPress={async () => {
          const r = await api.post<{ id: string }>('/conversations', { doctor_id: b.doctor_id });
          router.push({ pathname: '/chats/[id]', params: { id: r.id } });
        }} />
        {['rejected', 'cancelled_by_patient', 'cancelled_by_doctor', 'completed', 'no_show'].includes(b.status) ? (
          <Button title="Book again" variant="secondary" onPress={() => router.push({ pathname: '/book/[doctorId]', params: { doctorId: b.doctor_id } })} />
        ) : null}
        {CANCELLABLE.includes(b.status) ? <Button title="Cancel appointment" variant="tertiary" onPress={() => setConfirm(true)} /> : null}
      </View>

      <ConfirmDialog visible={confirm} title="Cancel this appointment?" message="The doctor will be told. You can book again any time." confirmLabel="Yes, cancel" cancelLabel="Keep appointment" destructive onConfirm={cancel} onCancel={() => setConfirm(false)}>
        <Input label="Reason (optional)" value={reason} onChangeText={setReason} maxLength={500} />
      </ConfirmDialog>
    </Screen>
  );
}

function Detail({ icon, label, value }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; value: string }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', gap: spacing.md }}>
      <Ionicons name={icon} size={20} color={t.textSecondary} style={{ marginTop: 2 }} />
      <View style={{ flex: 1 }}>
        <Text variant="caption" color="secondary">{label}</Text>
        <Text>{value}</Text>
      </View>
    </View>
  );
}
