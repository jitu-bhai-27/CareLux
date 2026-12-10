import { router } from 'expo-router';
import React from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconButton, Text } from '@/components/ui';
import { spacing } from '@/theme/tokens';
import { useTheme } from '@/theme/ThemeProvider';

export function TabHeader({ title, subtitle, unreadNotifications, showChat = true }: { title: string; subtitle?: string; unreadNotifications?: number; showChat?: boolean }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={{ paddingTop: insets.top + spacing.sm, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm, backgroundColor: t.bg, flexDirection: 'row', alignItems: 'center' }}>
      <View style={{ flex: 1 }}>
        {subtitle ? <Text variant="caption" color="secondary">{subtitle}</Text> : null}
        <Text variant="title" accessibilityRole="header">{title}</Text>
      </View>
      {showChat ? <IconButton icon="chatbubbles-outline" label="Messages" onPress={() => router.push('/chats')} /> : null}
      <IconButton icon="notifications-outline" label="Notifications" badge={unreadNotifications} onPress={() => router.push('/notifications')} />
    </View>
  );
}
