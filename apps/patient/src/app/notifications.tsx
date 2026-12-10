import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import React from 'react';
import { Pressable, View } from 'react-native';
import { api } from '@/api/client';
import { Button, EmptyState, ErrorState, Screen, SkeletonList, Text } from '@/components/ui';
import { relativeTime } from '@/lib/format';
import { useQuery } from '@/state/useQuery';
import { useTheme } from '@/theme/ThemeProvider';
import { radius, spacing } from '@/theme/tokens';

interface N { id: string; type: string; title: string; body: string | null; deep_link: string | null; read_at: string | null; created_at: string }

/** Only in-app links we know about are followed; anything else is ignored. */
function open(link: string | null) {
  if (!link) return;
  const m = link.match(/^\/?(booking|visit|chats)\/([0-9a-f-]{36})$/i);
  if (m) router.push({ pathname: `/${m[1]}/[id]` as any, params: { id: m[2] } });
}

export default function Notifications() {
  const t = useTheme();
  const q = useQuery(() => api.get<{ unread: number; items: N[] }>('/notifications?limit=50'), [], { refetchOnFocus: true });
  const markAll = async () => { await api.post('/notifications/read', {}); await q.refresh(); };
  const tap = async (n: N) => {
    if (!n.read_at) api.post('/notifications/read', { ids: [n.id] }).then(() => q.refresh()).catch(() => {});
    open(n.deep_link);
  };
  return (
    <Screen onRefresh={q.refresh} refreshing={q.refreshing}>
      {q.loading ? <SkeletonList n={4} h={72} />
        : q.error && !q.data ? <ErrorState error={q.error} onRetry={q.reload} />
        : q.data!.items.length === 0 ? <EmptyState icon="notifications-outline" title="You’re all caught up" message="Appointment updates and messages show up here." />
        : (
          <View style={{ gap: spacing.sm }}>
            {q.data!.unread > 0 ? <Button title="Mark all as read" variant="tertiary" onPress={markAll} /> : null}
            {q.data!.items.map((n) => (
              <Pressable key={n.id} accessibilityRole="button" accessibilityLabel={`${n.read_at ? '' : 'Unread. '}${n.title}`} onPress={() => tap(n)}
                style={{ flexDirection: 'row', gap: spacing.md, padding: spacing.md, borderRadius: radius.md, backgroundColor: n.read_at ? t.surface : t.primarySoft, borderWidth: 1, borderColor: t.border }}>
                <Ionicons name={n.read_at ? 'notifications-outline' : 'notifications'} size={22} color={t.primary} />
                <View style={{ flex: 1 }}>
                  <Text variant="bodyStrong">{n.title}</Text>
                  {n.body ? <Text color="secondary">{n.body}</Text> : null}
                  <Text variant="caption" color="secondary">{relativeTime(n.created_at)}</Text>
                </View>
              </Pressable>
            ))}
          </View>
        )}
    </Screen>
  );
}
