import React, { useState } from 'react';
import { View } from 'react-native';
import { api } from '@/api/client';
import { BottomSheet, Button, Chip, ConfirmDialog, EmptyState, ErrorState, Banner, Input, Row, Screen, SkeletonList, Text } from '@/components/ui';
import { ageFrom } from '@/lib/format';
import { nameOk, validDob } from '@/lib/validate';
import { useQuery } from '@/state/useQuery';
import { spacing } from '@/theme/tokens';

interface Dep { id: string; full_name: string; relation: string | null; date_of_birth: string | null; gender: string | null }
const GENDERS = [['female', 'Female'], ['male', 'Male'], ['other', 'Other'], ['prefer_not_to_say', 'Prefer not to say']] as const;

export default function Family() {
  const q = useQuery(() => api.get<{ items: Dep[] }>('/me/dependents'), [], { refetchOnFocus: true });
  const [edit, setEdit] = useState<Partial<Dep> | null>(null);
  const [del, setDel] = useState<Dep | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const items = q.data?.items ?? [];

  const save = async () => {
    if (!edit) return;
    const e: Record<string, string> = {};
    if (!nameOk(edit.full_name ?? '')) e.name = 'Enter their full name';
    const dob = (edit.date_of_birth ?? '').slice(0, 10);
    if (dob && !validDob(dob)) e.dob = 'Use YYYY-MM-DD, for example 1958-06-21';
    setErrors(e); setFormError(null);
    if (Object.keys(e).length) return;
    const body = { full_name: edit.full_name!.trim(), relation: edit.relation?.trim() || undefined, date_of_birth: dob || undefined, gender: edit.gender ?? undefined };
    try {
      if (edit.id) await api.put(`/me/dependents/${edit.id}`, body); else await api.post('/me/dependents', body);
      setEdit(null); await q.refresh();
    } catch (err: any) { setFormError(err.message); }
  };
  const remove = async () => {
    const d = del; setDel(null);
    if (!d) return;
    try { await api.del(`/me/dependents/${d.id}`); setPageError(null); await q.refresh(); } catch (err: any) { setPageError(err.message); }
  };

  return (
    <Screen onRefresh={q.refresh} refreshing={q.refreshing} footer={items.length < 10 ? <Button title="Add family member" icon="add" onPress={() => { setErrors({}); setFormError(null); setEdit({}); }} /> : undefined}>
      {pageError ? <Banner tone="warning" message={pageError} action={{ label: 'OK', onPress: () => setPageError(null) }} /> : null}
      {q.loading ? <SkeletonList n={2} h={64} />
        : q.error && !q.data ? <ErrorState error={q.error} onRetry={q.reload} />
        : items.length === 0 ? <EmptyState icon="people-outline" title="No family members yet" message="Add a parent, child or spouse to book a doctor visit for them." />
        : items.map((d) => {
          const age = ageFrom(d.date_of_birth);
          return <Row key={d.id} icon="person-outline" label={d.full_name} value={[d.relation, age !== null ? `${age} yrs` : null].filter(Boolean).join(' · ') || undefined} onPress={() => { setErrors({}); setFormError(null); setEdit(d); }} />;
        })}
      <BottomSheet visible={!!edit} onClose={() => setEdit(null)} title={edit?.id ? 'Edit family member' : 'Add family member'}>
        {edit ? (
          <View>
            <Input label="Full name" value={edit.full_name ?? ''} onChangeText={(v) => setEdit({ ...edit, full_name: v })} autoCapitalize="words" error={errors.name} />
            <Input label="Relation (optional)" value={edit.relation ?? ''} onChangeText={(v) => setEdit({ ...edit, relation: v })} placeholder="Mother, son…" />
            <Input label="Date of birth (optional)" value={(edit.date_of_birth ?? '').slice(0, 10)} onChangeText={(v) => setEdit({ ...edit, date_of_birth: v })} placeholder="YYYY-MM-DD" maxLength={10} error={errors.dob} />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.lg }}>
              {GENDERS.map(([v, l]) => <Chip key={v} label={l} selected={edit.gender === v} onPress={() => setEdit({ ...edit, gender: edit.gender === v ? null : v })} />)}
            </View>
            {formError ? <Text color="danger" style={{ marginBottom: spacing.sm }}>{formError}</Text> : null}
            <Button title="Save" onPress={save} />
            {edit.id ? <Button title="Remove" variant="destructive" onPress={() => { const d = edit as Dep; setEdit(null); setDel(d); }} style={{ marginTop: spacing.sm }} /> : null}
          </View>
        ) : null}
      </BottomSheet>
      <ConfirmDialog visible={!!del} title={`Remove ${del?.full_name ?? ''}?`} message="Family members who already have appointments cannot be removed." confirmLabel="Remove" destructive onCancel={() => setDel(null)} onConfirm={remove} />
    </Screen>
  );
}
