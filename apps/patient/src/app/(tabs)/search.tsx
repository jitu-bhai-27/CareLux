import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, Switch, TextInput, View } from 'react-native';
import { api } from '@/api/client';
import { DoctorCard, DoctorListItem } from '@/components/domain';
import { LocationBar } from '@/components/LocationBar';
import { TabHeader } from '@/components/TabHeader';
import { BottomSheet, Button, Chip, EmptyState, ErrorState, SkeletonList, Text } from '@/components/ui';
import { useLocationCtx } from '@/state/location';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, size, spacing } from '@/theme/tokens';

const SORTS = [
  ['nearest', 'Nearest first'], ['farthest', 'Farthest first'], ['rating', 'Highest rated'], ['experience', 'Most experienced'],
  ['fee_low', 'Fee: low to high'], ['fee_high', 'Fee: high to low'],
] as const;
const LANGS = ['English', 'Hindi', 'Punjabi', 'Tamil', 'Urdu', 'Bengali'];
const FEES: [string, number | null][] = [['Any', null], ['Up to ₹500', 50000], ['Up to ₹1,000', 100000], ['Up to ₹1,500', 150000]];
const PAGE = 15;

interface Filters {
  specialty_id?: string; problem_id?: string; language?: string; min_rating?: number; max_fee?: number | null;
  home_visit?: boolean; open_now?: boolean; serves_location?: boolean; sort?: string;
}

export function buildDoctorQuery(q: string, f: Filters, place: { lat?: number; lng?: number; pin?: string } | null, offset: number) {
  const p = new URLSearchParams();
  if (q.trim()) p.set('q', q.trim());
  if (f.specialty_id) p.set('specialty_id', f.specialty_id);
  if (f.problem_id) p.set('problem_id', f.problem_id);
  if (f.language) p.set('language', f.language);
  if (f.min_rating) p.set('min_rating', String(f.min_rating));
  if (f.max_fee) p.set('max_fee', String(f.max_fee));
  if (f.home_visit) p.set('home_visit', 'true');
  if (f.open_now) p.set('open_now', 'true');
  if (f.serves_location && (place?.pin || place?.lat !== undefined)) p.set('serves_location', 'true');
  if (place?.lat !== undefined && place?.lng !== undefined) { p.set('lat', String(place.lat)); p.set('lng', String(place.lng)); }
  if (place?.pin) p.set('pin_code', place.pin);
  if (f.sort) p.set('sort', f.sort);
  p.set('limit', String(PAGE));
  p.set('offset', String(offset));
  return p.toString();
}

export default function Search() {
  const t = useTheme();
  const params = useLocalSearchParams<{ specialty_id?: string; problem_id?: string; q?: string; label?: string }>();
  const { place } = useLocationCtx();
  const [text, setText] = useState(params.q ?? '');
  const [query, setQuery] = useState(params.q ?? '');
  const [filters, setFilters] = useState<Filters>({ specialty_id: params.specialty_id, problem_id: params.problem_id });
  const [sheet, setSheet] = useState(false);
  const [items, setItems] = useState<DoctorListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');
  const [error, setError] = useState<unknown>(null);
  const [more, setMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const seq = useRef(0);

  // New route params (from Home or "Describe your problem") replace the filters; they do not stack.
  useEffect(() => {
    if (params.specialty_id !== undefined || params.problem_id !== undefined || params.q !== undefined) {
      setFilters((f) => ({ ...f, specialty_id: params.specialty_id, problem_id: params.problem_id }));
      setText(params.q ?? ''); setQuery(params.q ?? '');
    }
  }, [params.specialty_id, params.problem_id, params.q]);

  // Debounce typing.
  useEffect(() => { const id = setTimeout(() => setQuery(text), 350); return () => clearTimeout(id); }, [text]);

  const load = useCallback(async (offset: number, mode: 'replace' | 'append' | 'refresh') => {
    const id = ++seq.current;
    if (mode === 'replace') setState('loading');
    if (mode === 'append') setMore(true);
    if (mode === 'refresh') setRefreshing(true);
    try {
      const r = await api.get<{ items: DoctorListItem[]; total: number }>(`/doctors?${buildDoctorQuery(query, filters, place, offset)}`);
      if (id !== seq.current) return;
      setItems((cur) => (mode === 'append' ? [...cur, ...r.items.filter((n) => !cur.some((c) => c.id === n.id))] : r.items));
      setTotal(r.total);
      setState('ok');
    } catch (e) {
      if (id !== seq.current) return;
      if (mode === 'append') return; // keep what is already on screen
      setError(e); setState('error');
    } finally {
      if (id === seq.current) { setMore(false); setRefreshing(false); }
    }
  }, [query, filters, place]);

  useEffect(() => { load(0, 'replace'); }, [load]);

  const active = ['language', 'min_rating', 'max_fee', 'home_visit', 'open_now', 'serves_location'].filter((k) => (filters as any)[k]).length + (filters.specialty_id || filters.problem_id ? 1 : 0);
  const sortLabel = SORTS.find((s) => s[0] === (filters.sort ?? (place?.lat !== undefined ? 'nearest' : 'rating')))![1];

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <TabHeader title="Find a doctor" showChat={false} />
      <View style={{ paddingHorizontal: spacing.lg, gap: spacing.sm, paddingBottom: spacing.sm }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: t.surface, borderRadius: radius.md, borderWidth: 1.5, borderColor: t.border, paddingHorizontal: spacing.md, minHeight: size.inputH }}>
          <Ionicons name="search" size={20} color={t.textSecondary} />
          <TextInput accessibilityLabel="Search doctors by name, specialty or registration number" value={text} onChangeText={setText} placeholder="Name, specialty or registration no."
            placeholderTextColor={t.textDisabled} returnKeyType="search" style={{ flex: 1, color: t.textPrimary, fontSize: 16, paddingHorizontal: spacing.sm, minHeight: size.inputH }} />
          {text ? <Pressable accessibilityLabel="Clear search" accessibilityRole="button" hitSlop={10} onPress={() => setText('')}><Ionicons name="close-circle" size={20} color={t.textDisabled} /></Pressable> : null}
        </View>
        <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center', flexWrap: 'wrap' }}>
          <LocationBar />
          <Chip label={active ? `Filters · ${active}` : 'Filters'} icon="options-outline" selected={active > 0} onPress={() => setSheet(true)} />
          <Chip label={sortLabel} icon="swap-vertical" onPress={() => setSheet(true)} />
        </View>
        {params.label && filters.specialty_id ? (
          <View style={{ flexDirection: 'row' }}>
            <Chip label={`${params.label}  ✕`} selected onPress={() => setFilters((f) => ({ ...f, specialty_id: undefined, problem_id: undefined }))} />
          </View>
        ) : null}
      </View>

      {state === 'loading' ? <View style={{ paddingHorizontal: spacing.lg }}><SkeletonList n={4} h={170} /></View>
        : state === 'error' && items.length === 0 ? <ErrorState error={error} onRetry={() => load(0, 'replace')} />
        : (
          <FlatList
            data={items}
            keyExtractor={(d) => d.id}
            renderItem={({ item }) => <DoctorCard d={item} />}
            contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl }}
            refreshing={refreshing}
            onRefresh={() => load(0, 'refresh')}
            onEndReachedThreshold={0.4}
            onEndReached={() => { if (state === 'ok' && !more && items.length < total) load(items.length, 'append'); }}
            ListHeaderComponent={<Text variant="caption" color="secondary" style={{ marginBottom: spacing.sm }}>{total} doctor{total === 1 ? '' : 's'}{place?.lat === undefined ? ' · set your location to sort by distance' : ''}</Text>}
            ListEmptyComponent={<EmptyState icon="search-outline" title="No doctors found" message="Try removing a filter or searching a different name." action={active ? { title: 'Clear filters', onPress: () => setFilters({}) } : undefined} />}
            ListFooterComponent={more ? <SkeletonList n={1} h={120} /> : undefined}
            keyboardShouldPersistTaps="handled"
          />
        )}

      <FilterSheet visible={sheet} onClose={() => setSheet(false)} filters={filters} onApply={(f) => { setFilters(f); setSheet(false); }} hasLocation={!!place} />
    </View>
  );
}

function FilterSheet({ visible, onClose, filters, onApply, hasLocation }: { visible: boolean; onClose: () => void; filters: Filters; onApply: (f: Filters) => void; hasLocation: boolean }) {
  const [f, setF] = useState<Filters>(filters);
  useEffect(() => { if (visible) setF(filters); }, [visible, filters]);
  const set = (p: Partial<Filters>) => setF((c) => ({ ...c, ...p }));
  const Toggle = ({ label, k, hint }: { label: string; k: 'home_visit' | 'open_now' | 'serves_location'; hint?: string }) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 52, gap: spacing.md }}>
      <View style={{ flex: 1 }}><Text>{label}</Text>{hint ? <Text variant="caption" color="secondary">{hint}</Text> : null}</View>
      <Switch accessibilityLabel={label} value={!!f[k]} onValueChange={(v) => set({ [k]: v })} />
    </View>
  );
  return (
    <BottomSheet visible={visible} onClose={onClose} title="Sort and filter">
      <Text variant="label" color="secondary" style={{ marginBottom: spacing.sm }}>Sort by</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.lg }}>
        {SORTS.map(([v, l]) => <Chip key={v} label={l} selected={f.sort === v} onPress={() => set({ sort: f.sort === v ? undefined : v })} />)}
      </View>
      <Text variant="label" color="secondary" style={{ marginBottom: spacing.sm }}>Language</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.lg }}>
        {LANGS.map((l) => <Chip key={l} label={l} selected={f.language === l} onPress={() => set({ language: f.language === l ? undefined : l })} />)}
      </View>
      <Text variant="label" color="secondary" style={{ marginBottom: spacing.sm }}>Minimum rating</Text>
      <View style={{ flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.lg }}>
        {[0, 3, 4, 4.5].map((r) => <Chip key={r} label={r ? `${r}+` : 'Any'} selected={(f.min_rating ?? 0) === r} onPress={() => set({ min_rating: r || undefined })} />)}
      </View>
      <Text variant="label" color="secondary" style={{ marginBottom: spacing.sm }}>Home visit fee</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.lg }}>
        {FEES.map(([l, v]) => <Chip key={l} label={l} selected={(f.max_fee ?? null) === v} onPress={() => set({ max_fee: v })} />)}
      </View>
      <Toggle label="Home visits only" k="home_visit" />
      <Toggle label="Open now" k="open_now" hint="Based on the doctor's set working hours" />
      {hasLocation ? <Toggle label="Visits my area" k="serves_location" hint="Doctor's service area covers your location" /> : null}
      <View style={{ flexDirection: 'row', gap: spacing.md, marginTop: spacing.lg }}>
        <Button title="Reset" variant="secondary" style={{ flex: 1 }} onPress={() => setF({})} />
        <Button title="Apply" style={{ flex: 2 }} onPress={() => onApply(f)} />
      </View>
    </BottomSheet>
  );
}
