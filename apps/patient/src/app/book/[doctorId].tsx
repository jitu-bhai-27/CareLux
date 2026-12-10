import { router, useLocalSearchParams } from 'expo-router';
import React, { useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, Switch, View } from 'react-native';
import { api, newKey } from '@/api/client';
import { Banner, Button, Card, Chip, ErrorState, Input, Screen, SectionTitle, Skeleton, Text } from '@/components/ui';
import { doctorTitle, formatDate, rupees } from '@/lib/format';
import { generateSlots } from '@/lib/slots';
import { isPin } from '@/lib/validate';
import { useAuth } from '@/state/auth';
import { useLocationCtx } from '@/state/location';
import { useQuery } from '@/state/useQuery';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';

type Service = 'home_visit' | 'consultation' | 'followup';
interface Doc {
  id: string; full_name: string; timezone: string; home_visit_available: boolean; accepting_bookings: boolean;
  home_visit_fee: number | null; consultation_fee: number | null; followup_fee: number | null; availability: string;
  schedule: { weekday: number; start_time: string; end_time: string; slot_minutes: number }[];
}
interface Dep { id: string; full_name: string; relation: string | null }
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export default function Book() {
  const t = useTheme();
  const { doctorId } = useLocalSearchParams<{ doctorId: string }>();
  const { profile } = useAuth();
  const { place } = useLocationCtx();
  const doc = useQuery(() => api.get<Doc>(`/doctors/${doctorId}`), [doctorId]);
  const busy = useQuery(() => api.get<{ booked: string[]; blocked: { starts_at: string; ends_at: string }[] }>(`/doctors/${doctorId}/busy?days=14`), [doctorId]);
  const deps = useQuery(() => api.get<{ items: Dep[] }>('/me/dependents'), [], { refetchOnFocus: true });

  // One idempotency key per form: a retry after a dropped connection returns the same booking instead of a duplicate.
  const key = useRef(newKey());
  const a = profile?.default_address ?? {};
  const [service, setService] = useState<Service | null>(null);
  const [forId, setForId] = useState<string | null>(null);
  const [mode, setMode] = useState<'asap' | 'slot'>('slot');
  const [dayKey, setDayKey] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [line1, setLine1] = useState<string>(a.line1 ?? '');
  const [city, setCity] = useState<string>(a.city ?? 'New Delhi');
  const [pin, setPin] = useState<string>(a.pin_code ?? place?.pin ?? '');
  const [landmark, setLandmark] = useState('');
  const [complaint, setComplaint] = useState('');
  const [share, setShare] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [emergencyMsg, setEmergencyMsg] = useState<string | null>(null);

  const d = doc.data;
  const services = useMemo(() => {
    if (!d) return [] as { v: Service; label: string; fee: number }[];
    const s: { v: Service; label: string; fee: number | null }[] = [
      { v: 'home_visit', label: 'Home visit', fee: d.home_visit_available ? d.home_visit_fee : null },
      { v: 'consultation', label: 'Consultation', fee: d.consultation_fee },
      { v: 'followup', label: 'Follow-up', fee: d.followup_fee },
    ];
    return s.filter((x) => x.fee !== null) as { v: Service; label: string; fee: number }[];
  }, [d]);
  const selected = services.find((s) => s.v === (service ?? services[0]?.v));
  const days = useMemo(() => (d ? generateSlots({ schedule: d.schedule, tz: d.timezone, busy: busy.data?.booked, blocked: busy.data?.blocked }) : []), [d, busy.data]);
  const activeDay = days.find((x) => x.key === dayKey) ?? days[0];
  const canAsap = d?.availability === 'open';

  if (doc.loading) return <Screen><Skeleton h={90} /><Skeleton h={160} /><Skeleton h={160} /></Screen>;
  if (doc.error || !d) return <Screen><ErrorState error={doc.error ?? { message: 'Doctor not found.' }} onRetry={doc.reload} /></Screen>;
  if (!d.accepting_bookings || services.length === 0) {
    return <Screen><ErrorState error={{ message: `${doctorTitle(d.full_name)} is not taking requests right now.` }} /></Screen>;
  }

  const submit = async () => {
    const e: Record<string, string> = {};
    if (!selected) e.service = 'Choose a service';
    if (mode === 'slot' && !slot) e.when = 'Choose a date and time';
    // The server requires an address for every service type (it also decides which doctors cover your area).
    if (line1.trim().length < 3) e.line1 = 'Enter the address for the visit';
    if (!isPin(pin)) e.pin = 'PIN code must be 6 digits';
    if (city.trim().length < 2) e.city = 'Enter the city';
    if (complaint.trim().length < 3) e.complaint = 'Briefly describe the problem';
    setErrors(e);
    setFormError(null);
    if (Object.keys(e).length) return;

    try {
      // Emergency screen: wording that suggests a life-threatening problem blocks routine booking.
      const tri = await api.post<{ emergency: boolean; emergency_message?: string }>('/catalog/triage/route', { text: complaint });
      if (tri.emergency) return setEmergencyMsg(tri.emergency_message ?? 'This may be an emergency. Call 112 now.');

      const gps = place?.lat !== undefined && place.pin === pin.trim() ? { lat: place.lat, lng: place.lng } : {};
      const booking = await api.post<{ id: string }>('/bookings', {
        doctor_id: d.id,
        service_type: selected!.v,
        is_immediate: mode === 'asap',
        scheduled_at: mode === 'slot' ? slot : undefined,
        dependent_id: forId ?? undefined,
        address: { line1: line1.trim(), city: city.trim(), pin_code: pin.trim(), landmark: landmark.trim() || undefined, ...gps },
        chief_complaint: complaint.trim(),
        share_history: share,
        emergency_screen_passed: true,
      }, { 'Idempotency-Key': key.current });
      // Replace, so Back from the appointment returns to the doctor profile, not to this finished form.
      router.replace({ pathname: '/booking/[id]', params: { id: booking.id, new: '1' } });
    } catch (err: any) {
      if (err.code === 'slot_taken') { setSlot(null); busy.reload(); }
      setFormError(err.message);
    }
  };

  return (
    <Screen keyboard footer={
      <View style={{ gap: spacing.sm }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline' }}>
          <Text color="secondary">Fee ({selected?.label.toLowerCase()})</Text>
          <Text variant="heading">{rupees(selected?.fee)}</Text>
        </View>
        <Text variant="caption" color="secondary">You pay {doctorTitle(d.full_name)} directly after the visit. Medicines, tests or other extras may cost more.</Text>
        <Button title="Send request" onPress={submit} />
      </View>
    }>
      {emergencyMsg ? (
        <Banner tone="danger" title="This may be an emergency" message={emergencyMsg} action={{ label: 'See emergency guidance', onPress: () => router.push('/emergency') }} />
      ) : null}
      <Text color="secondary" style={{ marginBottom: spacing.md }}>With {doctorTitle(d.full_name)}. The doctor must accept before this is confirmed.</Text>

      <SectionTitle>Service</SectionTitle>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        {services.map((s) => <Chip key={s.v} label={`${s.label} · ${rupees(s.fee)}`} selected={selected?.v === s.v} onPress={() => setService(s.v)} />)}
      </View>

      <SectionTitle>Who is it for?</SectionTitle>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
        <Chip label="Me" selected={forId === null} onPress={() => setForId(null)} />
        {deps.data?.items.map((p) => <Chip key={p.id} label={p.relation ? `${p.full_name} (${p.relation})` : p.full_name} selected={forId === p.id} onPress={() => setForId(p.id)} />)}
        <Chip label="+ Add family member" icon="person-add-outline" onPress={() => router.push('/family')} />
      </View>

      <SectionTitle>When</SectionTitle>
      <View style={{ flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md }}>
        <Chip label="Choose a time" selected={mode === 'slot'} onPress={() => setMode('slot')} />
        <Chip label="As soon as possible" selected={mode === 'asap'} onPress={() => canAsap && setMode('asap')} />
      </View>
      {!canAsap ? <Text variant="caption" color="secondary" style={{ marginBottom: spacing.md }}>"As soon as possible" is available only while the doctor is open.</Text> : null}
      {mode === 'slot' ? (
        days.length === 0 ? (
          <Card><Text color="secondary">No free times in the next 14 days. The doctor may not have set working hours yet.</Text></Card>
        ) : (
          <>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm, paddingBottom: spacing.md }}>
              {days.map((x) => {
                const on = x.key === activeDay?.key;
                return (
                  <Pressable key={x.key} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`${DAYS[x.weekday]} ${x.day} ${MONTHS[x.month]}, ${x.slots.length} times available`}
                    onPress={() => { setDayKey(x.key); setSlot(null); }}
                    style={{ width: 64, minHeight: 72, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: on ? t.primary : t.border, backgroundColor: on ? t.primary : t.surface }}>
                    <Text variant="caption" style={{ color: on ? t.onPrimary : t.textSecondary }}>{DAYS[x.weekday]}</Text>
                    <Text variant="heading" style={{ color: on ? t.onPrimary : t.textPrimary }}>{x.day}</Text>
                    <Text variant="caption" style={{ color: on ? t.onPrimary : t.textSecondary }}>{MONTHS[x.month]}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              {activeDay?.slots.map((s) => <Chip key={s.iso} label={s.label} selected={slot === s.iso} onPress={() => setSlot(s.iso)} />)}
            </View>
            {slot ? <Text variant="caption" color="secondary" style={{ marginTop: spacing.sm }}>Selected: {formatDate(slot, d.timezone)}</Text> : null}
          </>
        )
      ) : null}
      {errors.when ? <Text variant="caption" color="danger" style={{ marginTop: spacing.xs }}>{errors.when}</Text> : null}

      <SectionTitle>{selected?.v === 'home_visit' ? 'Visit address' : 'Your address'}</SectionTitle>
      <Input label="House / street" value={line1} onChangeText={setLine1} autoComplete="street-address" error={errors.line1} />
      <Input label="Landmark (optional)" value={landmark} onChangeText={setLandmark} />
      <View style={{ flexDirection: 'row', gap: spacing.md }}>
        <View style={{ flex: 1 }}><Input label="City" value={city} onChangeText={setCity} error={errors.city} /></View>
        <View style={{ flex: 1 }}><Input label="PIN code" value={pin} onChangeText={(v) => setPin(v.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" maxLength={6} error={errors.pin} /></View>
      </View>

      <SectionTitle>What is the problem?</SectionTitle>
      <Input label="Symptoms and anything the doctor should know" value={complaint} onChangeText={setComplaint} multiline numberOfLines={4} textAlignVertical="top" style={{ minHeight: 96 }} error={errors.complaint}
        hint="Not for emergencies. For severe chest pain, trouble breathing or stroke signs call 112." />

      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
        <View style={{ flex: 1 }}>
          <Text variant="bodyStrong">Share my medical history</Text>
          <Text variant="caption" color="secondary">Lets this doctor see your past visit reports for 30 days. You can turn it off any time in Privacy and consent.</Text>
        </View>
        <Switch accessibilityLabel="Share my medical history with this doctor" value={share} onValueChange={setShare} />
      </Card>

      {formError ? <Banner tone="danger" message={formError} /> : null}
    </Screen>
  );
}
