import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { Pressable, View } from 'react-native';
import { api } from '@/api/client';
import { Avatar, Chip, EmptyState, ErrorState, Screen, SkeletonList, Text } from '@/components/ui';
import { doctorTitle, relativeTime } from '@/lib/format';
import { useRealtime } from '@/state/realtime';
import { useQuery } from '@/state/useQuery';
import { useTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';

export interface Conv {
  id: string; state: 'pending' | 'active' | 'closed'; initiated_by: string; other_id: string; other_name: string; other_photo: string | null; other_specialty: string | null;
  other_online: boolean; muted: boolean; archived: boolean; blocked_by_me: boolean; unread: number;
  last_type: string | null; last_sender: string | null; last_sent_at: string | null; last_body: string | null; last_deleted: boolean;
}

export const lastLine = (c: Conv) =>
  !c.last_type ? 'No messages yet' : c.last_deleted ? 'This message was deleted'
  : c.last_type === 'text' || c.last_type === 'location' ? (c.last_type === 'location' ? 'Location' : c.last_body ?? '')
  : ({ image: 'Photo', video: 'Video', voice: 'Voice note', document: 'Document' } as Record<string, string>)[c.last_type] ?? 'Message';

export default function Chats() {
  const t = useTheme();
  const [archived, setArchived] = useState(false);
  const q = useQuery(() => api.get<{ items: Conv[] }>(`/conversations?archived=${archived}`), [archived], { refetchOnFocus: true });
  const reload = useCallback(() => q.refresh(), [q]);
  useRealtime((e) => { if (['message.new', 'message.deleted', 'message.edited', 'conversation.updated'].includes(e.type)) reload(); });

  return (
    <Screen onRefresh={q.refresh} refreshing={q.refreshing}>
      <View style={{ flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md }}>
        <Chip label="Chats" selected={!archived} onPress={() => setArchived(false)} />
        <Chip label="Archived" selected={archived} onPress={() => setArchived(true)} />
      </View>
      {q.loading ? <SkeletonList n={5} h={72} />
        : q.error && !q.data ? <ErrorState error={q.error} onRetry={q.reload} />
        : q.data!.items.length === 0 ? (
          <EmptyState icon="chatbubbles-outline" title={archived ? 'No archived chats' : 'No messages yet'}
            message={archived ? undefined : 'Open a doctor’s profile and tap Message to start a conversation.'}
            action={archived ? undefined : { title: 'Find a doctor', onPress: () => router.push('/(tabs)/search') }} />
        ) : q.data!.items.map((c) => (
          <Pressable key={c.id} accessibilityRole="button" accessibilityLabel={`${doctorTitle(c.other_name)}, ${c.unread ? `${c.unread} unread, ` : ''}${lastLine(c)}`}
            onPress={() => router.push({ pathname: '/chats/[id]', params: { id: c.id } })}
            style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center', minHeight: 72, borderBottomWidth: 1, borderBottomColor: t.border, paddingVertical: spacing.sm }}>
            <View>
              <Avatar name={c.other_name} uri={c.other_photo} />
              {c.other_online ? <View style={{ position: 'absolute', right: 0, bottom: 0, width: 12, height: 12, borderRadius: 6, backgroundColor: t.success, borderWidth: 2, borderColor: t.bg }} /> : null}
            </View>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm }}>
                <Text variant="bodyStrong" numberOfLines={1} style={{ flex: 1 }}>{doctorTitle(c.other_name)}</Text>
                {c.last_sent_at ? <Text variant="caption" color={c.unread ? 'primary' : 'secondary'}>{relativeTime(c.last_sent_at)}</Text> : null}
              </View>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
                <Text variant="caption" color="secondary" numberOfLines={1} style={{ flex: 1 }}>
                  {c.state === 'pending' && c.initiated_by !== c.other_id ? 'Waiting for the doctor to reply' : lastLine(c)}
                </Text>
                {c.muted ? <Ionicons name="notifications-off" size={14} color={t.textDisabled} accessibilityLabel="Muted" /> : null}
                {c.unread ? (
                  <View style={{ minWidth: 20, height: 20, borderRadius: 10, backgroundColor: t.primary, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 }}>
                    <Text variant="caption" style={{ color: t.onPrimary, fontSize: 11 }}>{c.unread > 99 ? '99+' : c.unread}</Text>
                  </View>
                ) : null}
              </View>
            </View>
          </Pressable>
        ))}
    </Screen>
  );
}
