import React, { useState } from 'react';
import { Switch, View } from 'react-native';
import { api } from '@/api/client';
import { Banner, Button, ConfirmDialog, ErrorState, Input, Row, Screen, SectionTitle, Skeleton, Text } from '@/components/ui';
import { formatDate, relativeTime } from '@/lib/format';
import { useAuth } from '@/state/auth';
import { useQuery } from '@/state/useQuery';
import { useTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';

interface Grant { id: string; doctor_name: string; scope: string; purpose: string | null; granted_at: string; expires_at: string | null; revoked_at: string | null }
interface Sess { id: string; device_name: string | null; platform: string | null; last_used_at: string | null; current: boolean }
interface Blocked { user_id: string; name: string }
type ReqType = 'export' | 'delete' | 'correction';
const REQ: Record<ReqType, { label: string; ask: string }> = {
  export: { label: 'Request a copy of my data', ask: 'We will prepare a copy of your data and contact you.' },
  correction: { label: 'Request a correction', ask: 'Tell us what is wrong. Clinical records are never overwritten; corrections are added as new versions.' },
  delete: { label: 'Request account deletion', ask: 'Medical records may have to be kept for the period the law requires. Our team will review your request.' },
};

export default function Privacy() {
  const t = useTheme();
  const { profile, reloadProfile } = useAuth();
  const grants = useQuery(() => api.get<{ items: Grant[] }>('/me/access-grants'), [], { refetchOnFocus: true });
  const sessions = useQuery(() => api.get<{ items: Sess[] }>('/me/sessions'), [], { refetchOnFocus: true });
  const blocks = useQuery(() => api.get<{ items: Blocked[] }>('/blocks'), [], { refetchOnFocus: true });
  const [hide, setHide] = useState<boolean | null>(null);
  const hidden = hide ?? !!(profile as any)?.hide_last_seen;
  const [msg, setMsg] = useState<string | null>(null);
  const [req, setReq] = useState<ReqType | null>(null);
  const [note, setNote] = useState('');
  const [revoke, setRevoke] = useState<Grant | null>(null);

  const run = async (fn: () => Promise<unknown>, ok?: string) => { try { await fn(); if (ok) setMsg(ok); } catch (e: any) { setMsg(e.message); } };
  const toggleHide = (v: boolean) => run(async () => { setHide(v); await api.put('/me', { full_name: profile!.full_name, hide_last_seen: v }); await reloadProfile(); });
  const submitReq = () => { const r = req; setReq(null); if (r) run(() => api.post('/me/data-requests', { type: r, note: note.trim() || undefined }), 'Request sent. We will get back to you.').finally(() => setNote('')); };
  const active = (grants.data?.items ?? []).filter((g) => !g.revoked_at && (!g.expires_at || new Date(g.expires_at) > new Date()));

  return (
    <Screen>
      {msg ? <Banner tone="info" message={msg} action={{ label: 'OK', onPress: () => setMsg(null) }} /> : null}

      <SectionTitle>Doctors who can see your history</SectionTitle>
      {grants.loading ? <Skeleton h={64} /> : grants.error && !grants.data ? <ErrorState error={grants.error} onRetry={grants.reload} />
        : active.length === 0 ? <Text color="secondary">No doctor has access to your past records right now. A doctor you book can ask for it, and you decide.</Text>
        : active.map((g) => <Row key={g.id} icon="medkit-outline" label={g.doctor_name} value={`Since ${formatDate(g.granted_at)}${g.expires_at ? ` · until ${formatDate(g.expires_at)}` : ''}`} right={<Text color="danger" variant="bodyStrong">Revoke</Text>} onPress={() => setRevoke(g)} />)}

      <SectionTitle>Chat privacy</SectionTitle>
      <Row icon="eye-off-outline" label="Hide my last seen and online status" right={<Switch accessibilityLabel="Hide last seen" value={hidden} onValueChange={toggleHide} trackColor={{ true: t.primary }} />} />
      {(blocks.data?.items ?? []).map((b) => <Row key={b.user_id} icon="ban-outline" label={b.name} value="Blocked" right={<Text color="primary" variant="bodyStrong">Unblock</Text>} onPress={() => run(async () => { await api.del(`/blocks/${b.user_id}`); await blocks.refresh(); })} />)}
      <Text variant="caption" color="secondary" style={{ marginTop: spacing.xs }}>Chats are encrypted in transit and at rest. CareLux staff can read a chat only after one of you reports it, and every such view is logged.</Text>

      <SectionTitle>Devices signed in</SectionTitle>
      {(sessions.data?.items ?? []).map((s) => (
        <Row key={s.id} icon="phone-portrait-outline" label={`${s.device_name ?? s.platform ?? 'Device'}${s.current ? ' (this device)' : ''}`} value={s.last_used_at ? `Last used ${relativeTime(s.last_used_at)}` : undefined}
          right={s.current ? undefined : <Text color="danger" variant="bodyStrong">Sign out</Text>} onPress={s.current ? undefined : () => run(async () => { await api.del(`/me/sessions/${s.id}`); await sessions.refresh(); }, 'Device signed out')} />
      ))}

      <SectionTitle>Your data</SectionTitle>
      {(Object.keys(REQ) as ReqType[]).map((k) => <Row key={k} icon={k === 'delete' ? 'trash-outline' : k === 'export' ? 'download-outline' : 'create-outline'} label={REQ[k].label} danger={k === 'delete'} onPress={() => { setNote(''); setReq(k); }} />)}

      <ConfirmDialog visible={!!revoke} title={`Stop sharing with ${revoke?.doctor_name ?? ''}?`} message="They will no longer see your past records." confirmLabel="Revoke access" destructive onCancel={() => setRevoke(null)}
        onConfirm={() => { const g = revoke; setRevoke(null); if (g) run(async () => { await api.del(`/me/access-grants/${g.id}`); await grants.refresh(); }, 'Access revoked'); }} />
      <ConfirmDialog visible={!!req} title={req ? REQ[req].label : ''} message={req ? REQ[req].ask : ''} confirmLabel="Send request" destructive={req === 'delete'} onCancel={() => setReq(null)} onConfirm={submitReq}>
        <Input label="Note (optional)" value={note} onChangeText={setNote} multiline maxLength={1000} />
      </ConfirmDialog>
    </Screen>
  );
}
