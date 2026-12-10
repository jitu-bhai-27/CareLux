import { Ionicons } from '@expo/vector-icons';
import { Image } from 'react-native';
import * as FileSystem from 'expo-file-system/legacy';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import * as Sharing from 'expo-sharing';
import React, { useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { api } from '@/api/client';
import { Text } from '@/components/ui';
import { fileSize, formatTime } from '@/lib/format';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';

export interface ChatMessage {
  id: string; conversation_id: string; sender_id: string; mine: boolean; type: 'text' | 'image' | 'video' | 'voice' | 'document' | 'location' | 'system';
  body: string | null; deleted: boolean; forwarded: boolean; edited: boolean; sent_at: string;
  attachment: { id: string; mime_type: string; size_bytes: number } | null;
  reply_to: { id: string; sender_id: string; type: string; body: string | null } | null;
  status?: 'sent' | 'delivered' | 'read';
  /** client-only */ local?: 'sending' | 'failed'; clientId?: string;
}

const attUrl = (id: string) => `${api.baseUrl}/attachments/${id}`;

export function Ticks({ status, local }: { status?: ChatMessage['status']; local?: ChatMessage['local'] }) {
  const t = useTheme();
  if (local === 'sending') return <Ionicons name="time-outline" size={14} color={t.textDisabled} accessibilityLabel="Sending" />;
  if (local === 'failed') return <Ionicons name="alert-circle" size={14} color={t.danger} accessibilityLabel="Not sent" />;
  if (status === 'read') return <Ionicons name="checkmark-done" size={15} color={t.info} accessibilityLabel="Read" />;
  if (status === 'delivered') return <Ionicons name="checkmark-done" size={15} color={t.textDisabled} accessibilityLabel="Delivered" />;
  return <Ionicons name="checkmark" size={15} color={t.textDisabled} accessibilityLabel="Sent" />;
}

export function Bubble({ m, onLongPress, onRetry, onJump }: { m: ChatMessage; onLongPress: (m: ChatMessage) => void; onRetry: (m: ChatMessage) => void; onJump: (id: string) => void }) {
  const t = useTheme();
  const mine = m.mine;
  const bg = mine ? t.primary : t.surface;
  const fg = mine ? t.onPrimary : t.textPrimary;
  const sub = mine ? t.onPrimary : t.textSecondary;

  return (
    <View style={{ alignSelf: mine ? 'flex-end' : 'flex-start', maxWidth: '82%', marginBottom: spacing.sm }}>
      <Pressable
        onLongPress={() => !m.local && onLongPress(m)}
        onPress={() => m.local === 'failed' && onRetry(m)}
        delayLongPress={250}
        accessibilityRole="button"
        accessibilityLabel={m.deleted ? 'Deleted message' : `${mine ? 'You' : 'Doctor'}: ${m.body ?? m.type}. Long press for options.`}
        style={{ backgroundColor: m.deleted ? 'transparent' : bg, borderRadius: radius.lg, borderBottomRightRadius: mine ? 4 : radius.lg, borderBottomLeftRadius: mine ? radius.lg : 4,
          paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderWidth: m.deleted || !mine ? 1 : 0, borderColor: t.border, gap: 4 }}
      >
        {m.forwarded && !m.deleted ? <View style={{ flexDirection: 'row', gap: 4, alignItems: 'center' }}><Ionicons name="arrow-redo" size={12} color={sub} /><Text variant="caption" style={{ color: sub }}>Forwarded</Text></View> : null}
        {m.reply_to && !m.deleted ? (
          <Pressable onPress={() => onJump(m.reply_to!.id)} style={{ borderLeftWidth: 3, borderLeftColor: mine ? t.onPrimary : t.primary, paddingLeft: spacing.sm, opacity: 0.9 }}>
            <Text variant="caption" style={{ color: sub }}>{m.reply_to.body ?? (m.reply_to.type === 'text' ? 'Message deleted' : `[${m.reply_to.type}]`)}</Text>
          </Pressable>
        ) : null}
        {m.deleted ? (
          <Text variant="caption" color="secondary" style={{ fontStyle: 'italic' }}>This message was deleted</Text>
        ) : m.type === 'text' ? (
          <Text style={{ color: fg }}>{m.body}</Text>
        ) : m.type === 'location' ? (
          <Pressable onPress={() => Linking.openURL(`https://maps.google.com/?q=${m.body}`)}><Text style={{ color: fg, textDecorationLine: 'underline' }}>Shared location</Text></Pressable>
        ) : m.attachment ? <Attachment m={m} fg={fg} /> : <Text style={{ color: fg }}>[{m.type}]</Text>}
        {m.type !== 'text' && m.body && !m.deleted && m.type !== 'location' ? <Text style={{ color: fg }}>{m.body}</Text> : null}
        <View style={{ flexDirection: 'row', alignSelf: 'flex-end', alignItems: 'center', gap: 4 }}>
          {m.edited && !m.deleted ? <Text variant="caption" style={{ color: sub, fontSize: 11 }}>edited</Text> : null}
          <Text variant="caption" style={{ color: sub, fontSize: 11 }}>{formatTime(m.sent_at)}</Text>
          {mine && !m.deleted ? <Ticks status={m.status} local={m.local} /> : null}
        </View>
      </Pressable>
      {m.local === 'failed' ? <Text variant="caption" color="danger" style={{ alignSelf: 'flex-end' }}>Not sent. Tap to retry.</Text> : null}
    </View>
  );
}

function Attachment({ m, fg }: { m: ChatMessage; fg: string }) {
  const a = m.attachment!;
  if (m.type === 'image') {
    return <Image source={{ uri: attUrl(a.id), headers: api.authHeader() }} accessibilityLabel="Photo" style={{ width: 220, height: 220, borderRadius: radius.md, backgroundColor: '#00000020' }} resizeMode="cover" />;
  }
  if (m.type === 'voice') return <VoiceNote id={a.id} fg={fg} />;
  return <FileChip id={a.id} mime={a.mime_type} size={a.size_bytes} fg={fg} kind={m.type} />;
}

function VoiceNote({ id, fg }: { id: string; fg: string }) {
  const player = useAudioPlayer({ uri: attUrl(id), headers: api.authHeader() });
  const status = useAudioPlayerStatus(player);
  const secs = Math.round(status.duration || 0);
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={status.playing ? 'Pause voice note' : 'Play voice note'} onPress={() => (status.playing ? player.pause() : player.play())}
      style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44, minWidth: 150 }}>
      <Ionicons name={status.playing ? 'pause-circle' : 'play-circle'} size={36} color={fg} />
      <Text style={{ color: fg }}>{secs ? `0:${String(secs).padStart(2, '0')}` : 'Voice note'}</Text>
    </Pressable>
  );
}

function FileChip({ id, mime, size, fg, kind }: { id: string; mime: string; size: number; fg: string; kind: string }) {
  const [busy, setBusy] = useState(false);
  const open = async () => {
    setBusy(true);
    try {
      const ext = mime === 'application/pdf' ? 'pdf' : mime.startsWith('video') ? 'mp4' : 'bin';
      const res = await FileSystem.downloadAsync(attUrl(id), `${FileSystem.cacheDirectory}att-${id}.${ext}`, { headers: api.authHeader() });
      if (res.status === 200 && (await Sharing.isAvailableAsync())) await Sharing.shareAsync(res.uri, { mimeType: mime });
    } catch { /* user can retry */ } finally { setBusy(false); }
  };
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={`Open ${kind}`} onPress={open} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44 }}>
      <Ionicons name={kind === 'video' ? 'videocam' : 'document-text'} size={28} color={fg} />
      <View><Text style={{ color: fg }}>{busy ? 'Opening…' : kind === 'video' ? 'Video' : 'Document'}</Text><Text variant="caption" style={{ color: fg, opacity: 0.8 }}>{fileSize(size)}</Text></View>
    </Pressable>
  );
}
