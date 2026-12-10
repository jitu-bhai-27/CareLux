import { Ionicons } from '@expo/vector-icons';
import { Tabs } from 'expo-router/js-tabs';
import React from 'react';
import { Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/theme/ThemeProvider';
import { size } from '@/theme/tokens';

type Icon = React.ComponentProps<typeof Ionicons>['name'];
const tab = (title: string, on: Icon, off: Icon) => ({
  title,
  tabBarIcon: ({ color, focused }: { color: any; focused: boolean }) => <Ionicons name={focused ? on : off} size={size.iconMd} color={color} />,
});

export default function TabsLayout() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <Tabs
      // Tabs keep their own history: Back inside a tab's nested screen returns there, not to Home.
      backBehavior="history"
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: t.primary,
        tabBarInactiveTintColor: t.textSecondary,
        tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
        tabBarStyle: { backgroundColor: t.surface, borderTopColor: t.border, height: size.bottomTabH + insets.bottom, paddingBottom: Math.max(insets.bottom, 6), paddingTop: 6 },
        tabBarHideOnKeyboard: Platform.OS === 'android',
        sceneStyle: { backgroundColor: t.bg },
      }}
    >
      <Tabs.Screen name="index" options={tab('Home', 'home', 'home-outline')} />
      <Tabs.Screen name="search" options={tab('Search', 'search', 'search-outline')} />
      <Tabs.Screen name="appointments" options={tab('Appointments', 'calendar', 'calendar-outline')} />
      <Tabs.Screen name="records" options={tab('Records', 'document-text', 'document-text-outline')} />
      <Tabs.Screen name="profile" options={tab('Profile', 'person', 'person-outline')} />
    </Tabs>
  );
}
