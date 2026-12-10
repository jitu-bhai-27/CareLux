import { Ionicons } from '@expo/vector-icons';
import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { Stack, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError, api, newKey } from '@/api/client';
import { Bubble, ChatMessage } from '@/components/chat/Bubble';
import { Banner, BottomSheet, ConfirmDialog, Input, Loading, Row, Text } from '@/components/ui';
import { doctorTitle } from '@/lib/format';
import { realtime, useRealtime } from '@/state/realtime';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';
import type { Conv } from './index';

const EDIT_WINDOW_MS = 15 * 60 * 1000;
const DELETE_EVERYONE_MS = 48 * 3600 * 1000;
type Pending = { type: ChatMessage['type']; body?: string; file?: { uri: string; name: string; type: string }; reply_to_id?: string };

export default function Chat() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const list = useRef<FlatList<ChatMessage>>(null);
  const [conv, setConv] = useState<Conv | null>(null);
  const [items, setItems] = useState<ChatMessage[]>([]); // newest first
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [text, setText] = useState('');
  const [reply, setReply] = useState<ChatMessage | null>(null);
  const [editing, setEditing] = useState<ChatMessage | null>(null);
  const [menu, setMenu] = useState<ChatMessage | null>(null);
  const [convMenu, setConvMenu] = useState(false);
  const [attachMenu, setAttachMenu] = useState(false);
  const [forwarding, setForwarding] = useState<ChatMessage | null>(null);
  const [targets, setTargets] = useState<Conv[]>([]);
  const [confirmDel, setConfirmDel] = useState<ChatMessage | null>(null);
  const [blockAsk, setBlockAsk] = useState(false);
  const [reportAsk, setReportAsk] = useState<{ type: 'conversation' | 'message'; id: string } | null>(null);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [typing, setTyping] = useState(false);
  const [searching, setSearching] = useState(false);
  const [term, setTerm] = useState('');
  const [results, setResults] = useState<ChatMessage[] | null>(null);
  const [recording, setRecording] = useState(false);
  const pendingRef = useRef(new Map<string, Pending>());
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingSent = useRef(0);
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);

  const upsert = useCallback((m: ChatMessage) => {
    setItems((cur) => {
      if (cur.some((x) => x.id === m.id)) return cur.map((x) => (x.id === m.id ? { ...x, ...m, local: undefined } : x));
      return [m, ...cur];
    });
  }, []);

  const markRead = useCallback(() => { api.post(`/conversations/${id}/read`, {}).catch(() => {}); }, [id]);

  const loadConv = useCallback(async () => {
    for (const archived of [false, true]) {
      const r = await api.get<{ items: Conv[] }>(`/conversations?archived=${archived}`);
      const c = r.items.find((x) => x.id === id);
      if (c) { setConv(c); return c; }
    }
    return null;
  }, [id]);

  const loadFirst = useCallback(async () => {
    setLoading(true); setLoadError(null);
    try {
      const [c, r] = await Promise.all([loadConv(), api.get<{ items: ChatMessage[]; has_more: boolean }>(`/conversations/${id}/messages?limit=30`)]);
      if (!c) throw new Error('Conversation not found');
      setItems(r.items); setMore(r.has_more);
      markRead();
    } catch (e: any) { setLoadError(e?.message ?? 'Could not load this chat'); } finally { setLoading(false); }
  }, [id, loadConv, markRead]);
  useEffect(() => { loadFirst(); }, [loadFirst]);

  const loadOlder = async () => {
    if (!more || loadingMore || items.length === 0 || results) return;
    setLoadingMore(true);
    try {
      const oldest = [...items].reverse().find((m) => !m.local);
      if (!oldest) return;
      const r = await api.get<{ items: ChatMessage[]; has_more: boolean }>(`/conversations/${id}/messages?limit=30&before=${oldest.id}`);
      setItems((cur) => [...cur, ...r.items.filter((n) => !cur.some((x) => x.id === n.id))]);
      setMore(r.has_more);
    } catch { /* user can scroll again */ } finally { setLoadingMore(false); }
  };

  useRealtime((e) => {
    if (e.type === 'rt.connected') { loadFirst(); return; }
    if (e.type === 'message.new' && e.message?.conversation_id === id) { upsert(e.message); if (!e.message.mine) markRead(); }
    else if (e.type === 'message.edited' && e.message?.conversation_id === id) upsert(e.message);
    else if (e.type === 'message.deleted' && e.conversation_id === id) setItems((cur) => cur.map((m) => (m.id === e.message_id ? { ...m, deleted: true, body: null, attachment: null } : m)));
    else if (e.type === 'message.receipt' && e.conversation_id === id) {
      const ids = new Set<string>(e.message_ids ?? []);
      setItems((cur) => cur.map((m) => (m.mine && (ids.size === 0 || ids.has(m.id)) && (e.status === 'read' || m.status !== 'read') ? { ...m, status: e.status } : m)));
    } else if (e.type === 'typing' && e.conversation_id === id) {
      setTyping(!!e.typing);
      if (typingTimer.current) clearTimeout(typingTimer.current);
      if (e.typing) typingTimer.current = setTimeout(() => setTyping(false), 6000);
    } else if (e.type === 'conversation.updated' && e.conversation_id === id) loadConv();
  });

  // ---- sending ----
  const send = async (clientId: string, p: Pending) => {
    pendingRef.current.set(clientId, p);
    try {
      let attachment_id: string | undefined;
      if (p.file) attachment_id = (await api.upload<{ id: string }>('/attachments', p.file)).id;
      const msg = await api.post<ChatMessage>(`/conversations/${id}/messages`, { client_msg_id: clientId, type: p.type, body: p.body, attachment_id, reply_to_id: p.reply_to_id });
      pendingRef.current.delete(clientId);
      setItems((cur) => {
        const without = cur.filter((x) => x.clientId !== clientId);
        return without.some((x) => x.id === msg.id) ? without.map((x) => (x.id === msg.id ? { ...x, ...msg } : x)) : [msg, ...without];
      });
      loadConv();
    } catch (e: any) {
      const blocking = e instanceof ApiError && [403, 422, 429].includes(e.status);
      if (blocking) { pendingRef.current.delete(clientId); setItems((cur) => cur.filter((x) => x.clientId !== clientId)); setNotice(e.message); }
      else setItems((cur) => cur.map((x) => (x.clientId === clientId ? { ...x, local: 'failed' } : x)));
    }
  };

  const queue = (p: Pending) => {
    const clientId = newKey();
    const local: ChatMessage = {
      id: clientId, clientId, conversation_id: id!, sender_id: 'me', mine: true, type: p.type, body: p.body ?? null, deleted: false, forwarded: false, edited: false,
      sent_at: new Date().toISOString(), attachment: p.file ? { id: '', mime_type: p.file.type, size_bytes: 0 } : null,
      reply_to: reply ? { id: reply.id, sender_id: reply.sender_id, type: reply.type, body: reply.body } : null, local: 'sending',
    };
    // A local attachment has no server id yet, so show it as a plain placeholder until the server copy arrives.
    if (p.file) local.attachment = null;
    if (p.file) local.body = p.type === 'image' ? '[Photo]' : p.type === 'voice' ? '[Voice note]' : '[Document]';
    setItems((cur) => [local, ...cur]);
    send(clientId, p);
  };

  const retry = (m: ChatMessage) => {
    const p = m.clientId ? pendingRef.current.get(m.clientId) : null;
    if (!p || !m.clientId) return;
    setItems((cur) => cur.map((x) => (x.clientId === m.clientId ? { ...x, local: 'sending' } : x)));
    send(m.clientId, p);
  };

  const onSend = async () => {
    const body = text.trim();
    if (!body) return;
    if (editing) {
      try {
        const m = await api.patch<ChatMessage>(`/messages/${editing.id}`, { body });
        upsert(m); setEditing(null); setText('');
      } catch (e: any) { setNotice(e.message); }
      return;
    }
    queue({ type: 'text', body, reply_to_id: reply?.id });
    setText(''); setReply(null);
    realtime_typing(false);
  };

  const realtime_typing = (on: boolean) => realtime.send({ type: 'typing', conversation_id: id, typing: on });
  const onChangeText = (v: string) => {
    setText(v);
    const now = Date.now();
    if (v && now - lastTypingSent.current > 3000) { lastTypingSent.current = now; realtime_typing(true); }
  };

  // ---- attachments ----
  const pickImage = async (camera: boolean) => {
    setAttachMenu(false);
    const perm = camera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) { setNotice(camera ? 'Allow camera access in Settings to take photos.' : 'Allow photo access in Settings to attach photos.'); return; }
    const r = camera ? await ImagePicker.launchCameraAsync({ quality: 0.7 }) : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7 });
    if (r.canceled || !r.assets[0]) return;
    const a = r.assets[0];
    const mime = a.mimeType === 'image/png' ? 'image/png' : 'image/jpeg';
    queue({ type: 'image', file: { uri: a.uri, name: a.fileName ?? `photo.${mime === 'image/png' ? 'png' : 'jpg'}`, type: mime }, reply_to_id: reply?.id });
    setReply(null);
  };
  const pickDoc = async () => {
    setAttachMenu(false);
    const r = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], copyToCacheDirectory: true });
    if (r.canceled || !r.assets[0]) return;
    const a = r.assets[0];
    const mime = a.mimeType ?? 'application/pdf';
    queue({ type: mime.startsWith('image/') ? 'image' : 'document', file: { uri: a.uri, name: a.name, type: mime }, reply_to_id: reply?.id });
    setReply(null);
  };

  const startRecording = async () => {
    try {
      const p = await requestRecordingPermissionsAsync();
      if (!p.granted) { setNotice('Allow microphone access in Settings to send voice notes.'); return; }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setRecording(true);
    } catch { setNotice('Could not start recording.'); }
  };
  const stopRecording = async (sendIt: boolean) => {
    setRecording(false);
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      if (sendIt && recorder.uri) { queue({ type: 'voice', file: { uri: recorder.uri, name: 'voice.m4a', type: 'audio/mp4' }, reply_to_id: reply?.id }); setReply(null); }
    } catch { setNotice('Could not save the recording.'); }
  };

  // ---- message actions ----
  const mineRecent = (m: ChatMessage, ms: number) => m.mine && Date.now() - new Date(m.sent_at).getTime() < ms;
  const doDelete = async (m: ChatMessage, scope: 'me' | 'everyone') => {
    setConfirmDel(null);
    try {
      await api.post(`/messages/${m.id}/delete`, { scope });
      setItems((cur) => (scope === 'me' ? cur.filter((x) => x.id !== m.id) : cur.map((x) => (x.id === m.id ? { ...x, deleted: true, body: null, attachment: null } : x))));
    } catch (e: any) { setNotice(e.message); }
  };
  const openForward = async (m: ChatMessage) => {
    setMenu(null); setForwarding(m);
    try { setTargets((await api.get<{ items: Conv[] }>('/conversations?archived=false')).items.filter((c) => c.state !== 'closed' && !c.blocked_by_me)); } catch { setTargets([]); }
  };
  const forwardTo = async (c: Conv) => {
    const m = forwarding; setForwarding(null);
    if (!m) return;
    try { await api.post(`/conversations/${c.id}/messages`, { client_msg_id: newKey(), forward_of: m.id }); setNotice(`Forwarded to ${doctorTitle(c.other_name)}`); } catch (e: any) { setNotice(e.message); }
  };
  const jump = (mid: string) => {
    const i = items.findIndex((x) => x.id === mid);
    if (i >= 0) list.current?.scrollToIndex({ index: i, animated: true, viewPosition: 0.5 });
    else setNotice('That message is older. Scroll up to load more.');
  };

  const runSearch = async (v: string) => {
    setTerm(v);
    if (v.trim().length < 2) { setResults(null); return; }
    try { setResults((await api.get<{ items: ChatMessage[] }>(`/conversations/${id}/messages?limit=50&search=${encodeURIComponent(v.trim())}`)).items); } catch { setResults([]); }
  };

  const setMute = async (hours: number | null) => {
    setConvMenu(false);
    try { await api.put(`/conversations/${id}/mute`, { until: hours === null ? null : new Date(Date.now() + hours * 3600_000).toISOString() }); await loadConv(); setNotice(hours === null ? 'Notifications on' : 'Notifications muted'); } catch (e: any) { setNotice(e.message); }
  };
  const toggleArchive = async () => {
    setConvMenu(false);
    try { await api.put(`/conversations/${id}/archive`, { archived: !conv?.archived }); await loadConv(); setNotice(conv?.archived ? 'Moved to chats' : 'Chat archived'); } catch (e: any) { setNotice(e.message); }
  };
  const toggleBlock = async () => {
    setBlockAsk(false);
    if (!conv) return;
    try { if (conv.blocked_by_me) await api.del(`/blocks/${conv.other_id}`); else await api.post('/blocks', { user_id: conv.other_id }); await loadConv(); } catch (e: any) { setNotice(e.message); }
  };
  const submitReport = async () => {
    const r = reportAsk; if (!r) return;
    if (reason.trim().length < 3) { setNotice('Please tell us briefly what went wrong.'); return; }
    try { await api.post('/reports', { target_type: r.type, target_id: r.id, reason: reason.trim() }); setReportAsk(null); setReason(''); setNotice('Report sent. Our team will review this chat.'); } catch (e: any) { setNotice(e.message); }
  };

  const shown = results ?? items;
  const canWrite = !!conv && conv.state !== 'closed' && !conv.blocked_by_me;
  const subtitle = typing ? 'typing…' : conv?.other_online ? 'online' : conv?.other_specialty ?? '';
  const title = useMemo(() => (conv ? doctorTitle(conv.other_name) : ''), [conv]);

  if (loading) return <Loading label="Opening chat" />;
  if (loadError) return <View style={{ flex: 1, backgroundColor: t.bg, justifyContent: 'center', padding: spacing.xl, gap: spacing.md }}><Text>{loadError}</Text><Pressable accessibilityRole="button" onPress={loadFirst}><Text color="primary">Try again</Text></Pressable></View>;

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: t.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={Platform.OS === 'ios' ? 90 : 0}>
      <Stack.Screen options={{
        headerTitle: () => (<View><Text variant="bodyStrong" numberOfLines={1}>{title}</Text>{subtitle ? <Text variant="caption" color={typing ? 'primary' : 'secondary'}>{subtitle}</Text> : null}</View>),
        headerRight: () => (
          <View style={{ flexDirection: 'row' }}>
            <Pressable accessibilityRole="button" accessibilityLabel="Search in chat" hitSlop={8} style={{ padding: spacing.sm }} onPress={() => { setSearching((s) => !s); setTerm(''); setResults(null); }}><Ionicons name="search" size={22} color={t.textPrimary} /></Pressable>
            <Pressable accessibilityRole="button" accessibilityLabel="Chat options" hitSlop={8} style={{ padding: spacing.sm }} onPress={() => setConvMenu(true)}><Ionicons name="ellipsis-vertical" size={22} color={t.textPrimary} /></Pressable>
          </View>
        ),
      }} />

      {searching ? (
        <View style={{ padding: spacing.sm, backgroundColor: t.surface, borderBottomWidth: 1, borderBottomColor: t.border }}>
          <TextInput autoFocus accessibilityLabel="Search messages" value={term} onChangeText={runSearch} placeholder="Search messages" placeholderTextColor={t.textDisabled}
            style={{ color: t.textPrimary, fontSize: 16, minHeight: 44, paddingHorizontal: spacing.md }} />
          {results ? <Text variant="caption" color="secondary" style={{ paddingHorizontal: spacing.md }}>{results.length} result{results.length === 1 ? '' : 's'}</Text> : null}
        </View>
      ) : null}
      {conv?.state === 'pending' ? <Banner tone="info" message={conv.initiated_by === conv.other_id ? 'This doctor wants to talk to you.' : 'You can send one message and one file until the doctor replies.'} /> : null}
      {conv?.state === 'closed' ? <Banner tone="warning" message="This conversation is closed." /> : null}
      {conv?.blocked_by_me ? <Banner tone="warning" message="You blocked this user. Unblock to send messages." action={{ label: 'Unblock', onPress: toggleBlock }} /> : null}
      {notice ? <Banner tone="info" message={notice} action={{ label: 'OK', onPress: () => setNotice(null) }} /> : null}

      <FlatList
        ref={list}
        data={shown}
        inverted
        keyExtractor={(m) => m.clientId ?? m.id}
        renderItem={({ item }) => <Bubble m={item} onLongPress={setMenu} onRetry={retry} onJump={jump} />}
        contentContainerStyle={{ padding: spacing.md }}
        onEndReached={loadOlder}
        onEndReachedThreshold={0.4}
        onScrollToIndexFailed={() => setNotice('That message is older. Scroll up to load more.')}
        keyboardShouldPersistTaps="handled"
        ListFooterComponent={loadingMore ? <Text variant="caption" color="secondary" style={{ textAlign: 'center' }}>Loading earlier messages…</Text> : undefined}
        ListEmptyComponent={<Text color="secondary" style={{ textAlign: 'center', transform: [{ scaleY: -1 }], marginTop: spacing.xl }}>{results ? 'No matching messages' : 'Say hello. Please do not share emergencies here; call 112 instead.'}</Text>}
      />

      {reply || editing ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.sm, paddingHorizontal: spacing.lg, backgroundColor: t.surface, borderTopWidth: 1, borderTopColor: t.border }}>
          <Ionicons name={editing ? 'create-outline' : 'arrow-undo'} size={18} color={t.primary} />
          <Text variant="caption" numberOfLines={1} style={{ flex: 1 }}>{editing ? 'Editing message' : `Replying: ${reply!.body ?? `[${reply!.type}]`}`}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Cancel" hitSlop={10} onPress={() => { setReply(null); setEditing(null); setText(''); }}><Ionicons name="close" size={20} color={t.textSecondary} /></Pressable>
        </View>
      ) : null}

      {canWrite ? (
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm, padding: spacing.sm, paddingBottom: Math.max(spacing.sm, insets.bottom), backgroundColor: t.surface, borderTopWidth: 1, borderTopColor: t.border }}>
          {recording ? (
            <>
              <Pressable accessibilityRole="button" accessibilityLabel="Discard recording" onPress={() => stopRecording(false)} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="trash-outline" size={24} color={t.danger} /></Pressable>
              <View style={{ flex: 1, minHeight: 44, justifyContent: 'center' }}><Text color="danger">● Recording…</Text></View>
              <Pressable accessibilityRole="button" accessibilityLabel="Send voice note" onPress={() => stopRecording(true)} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: t.primary, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="send" size={20} color={t.onPrimary} /></Pressable>
            </>
          ) : (
            <>
              {!editing ? <Pressable accessibilityRole="button" accessibilityLabel="Attach" onPress={() => setAttachMenu(true)} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="add-circle-outline" size={28} color={t.textSecondary} /></Pressable> : null}
              <TextInput accessibilityLabel="Message" value={text} onChangeText={onChangeText} placeholder="Message" placeholderTextColor={t.textDisabled} multiline maxLength={4000}
                style={{ flex: 1, maxHeight: 120, minHeight: 44, color: t.textPrimary, fontSize: 16, backgroundColor: t.bg, borderRadius: radius.lg, paddingHorizontal: spacing.md, paddingTop: 10, paddingBottom: 10 }} />
              {text.trim() ? (
                <Pressable accessibilityRole="button" accessibilityLabel={editing ? 'Save edit' : 'Send'} onPress={onSend} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: t.primary, alignItems: 'center', justifyContent: 'center' }}><Ionicons name={editing ? 'checkmark' : 'send'} size={20} color={t.onPrimary} /></Pressable>
              ) : (
                <Pressable accessibilityRole="button" accessibilityLabel="Record voice note" onPress={startRecording} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="mic" size={26} color={t.primary} /></Pressable>
              )}
            </>
          )}
        </View>
      ) : null}

      {/* Message actions */}
      <BottomSheet visible={!!menu} onClose={() => setMenu(null)} title="Message">
        {menu ? (
          <View>
            {!menu.deleted ? <Row icon="arrow-undo-outline" label="Reply" onPress={() => { setReply(menu); setMenu(null); }} /> : null}
            {!menu.deleted ? <Row icon="arrow-redo-outline" label="Forward" onPress={() => openForward(menu)} /> : null}
            {menu.type === 'text' && menu.body && !menu.deleted ? <Row icon="create-outline" label="Edit" value={mineRecent(menu, EDIT_WINDOW_MS) ? undefined : 'Only within 15 minutes'} onPress={() => { if (mineRecent(menu, EDIT_WINDOW_MS)) { setEditing(menu); setText(menu.body!); setMenu(null); } }} /> : null}
            {!menu.mine && !menu.deleted ? <Row icon="flag-outline" label="Report message" onPress={() => { setReportAsk({ type: 'message', id: menu.id }); setMenu(null); }} /> : null}
            <Row icon="trash-outline" label="Delete" danger onPress={() => { setConfirmDel(menu); setMenu(null); }} />
          </View>
        ) : null}
      </BottomSheet>

      <ConfirmDialog visible={!!confirmDel} title="Delete message?" confirmLabel={confirmDel && mineRecent(confirmDel, DELETE_EVERYONE_MS) && !confirmDel.deleted ? 'Delete for everyone' : 'Delete for me'}
        destructive onCancel={() => setConfirmDel(null)}
        onConfirm={async () => { if (confirmDel) await doDelete(confirmDel, mineRecent(confirmDel, DELETE_EVERYONE_MS) && !confirmDel.deleted ? 'everyone' : 'me'); }}
        message={confirmDel && mineRecent(confirmDel, DELETE_EVERYONE_MS) && !confirmDel.deleted ? 'It will be removed for both of you. You can also remove it only from your phone.' : 'It will be removed from your phone only.'}>
        {confirmDel && mineRecent(confirmDel, DELETE_EVERYONE_MS) && !confirmDel.deleted ? <Pressable accessibilityRole="button" onPress={() => doDelete(confirmDel, 'me')} style={{ minHeight: 44, justifyContent: 'center' }}><Text color="primary">Delete for me only</Text></Pressable> : null}
      </ConfirmDialog>

      {/* Attach */}
      <BottomSheet visible={attachMenu} onClose={() => setAttachMenu(false)} title="Send">
        <Row icon="camera-outline" label="Camera" onPress={() => pickImage(true)} />
        <Row icon="image-outline" label="Photo library" onPress={() => pickImage(false)} />
        <Row icon="document-outline" label="Document (PDF)" onPress={pickDoc} />
        <Text variant="caption" color="secondary" style={{ marginTop: spacing.sm }}>Files up to 25 MB. Chats are private between you and the doctor; CareLux staff can read a chat only if it is reported.</Text>
      </BottomSheet>

      {/* Forward */}
      <BottomSheet visible={!!forwarding} onClose={() => setForwarding(null)} title="Forward to">
        {targets.length === 0 ? <Text color="secondary">No other chats available.</Text> : targets.map((c) => <Row key={c.id} icon="person-circle-outline" label={doctorTitle(c.other_name)} onPress={() => forwardTo(c)} />)}
      </BottomSheet>

      {/* Chat options */}
      <BottomSheet visible={convMenu} onClose={() => setConvMenu(false)} title="Chat options">
        {conv?.muted ? <Row icon="notifications-outline" label="Unmute notifications" onPress={() => setMute(null)} /> : (
          <>
            <Row icon="notifications-off-outline" label="Mute for 8 hours" onPress={() => setMute(8)} />
            <Row icon="notifications-off-outline" label="Mute for 1 week" onPress={() => setMute(168)} />
          </>
        )}
        <Row icon="archive-outline" label={conv?.archived ? 'Unarchive chat' : 'Archive chat'} onPress={toggleArchive} />
        <Row icon="flag-outline" label="Report this chat" onPress={() => { setConvMenu(false); setReportAsk({ type: 'conversation', id: id! }); }} />
        <Row icon="ban-outline" label={conv?.blocked_by_me ? 'Unblock' : 'Block'} danger={!conv?.blocked_by_me} onPress={() => { setConvMenu(false); if (conv?.blocked_by_me) toggleBlock(); else setBlockAsk(true); }} />
      </BottomSheet>

      <ConfirmDialog visible={blockAsk} title={`Block ${conv ? doctorTitle(conv.other_name) : ''}?`} message="They will not be able to message you. You can unblock any time from this chat or from Privacy." confirmLabel="Block" destructive onCancel={() => setBlockAsk(false)} onConfirm={toggleBlock} />

      <ConfirmDialog visible={!!reportAsk} title={reportAsk?.type === 'message' ? 'Report message' : 'Report chat'} confirmLabel="Send report" onCancel={() => { setReportAsk(null); setReason(''); }} onConfirm={submitReport}
        message="CareLux staff will review the reported chat. Nobody else can read your chats.">
        <Input label="What went wrong?" value={reason} onChangeText={setReason} multiline maxLength={500} />
      </ConfirmDialog>
    </KeyboardAvoidingView>
  );
}
