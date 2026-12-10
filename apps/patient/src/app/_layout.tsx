import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import React, { useEffect } from 'react';
import { View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Banner, Text } from '@/components/ui';
import { AuthProvider, useAuth } from '@/state/auth';
import { LocationProvider } from '@/state/location';
import { NetworkProvider, useOnline } from '@/state/network';
import { ThemeProvider, useTheme } from '@/theme/ThemeProvider';

SplashScreen.preventAutoHideAsync().catch(() => {});

function Shell() {
  const t = useTheme();
  const { status } = useAuth();
  const online = useOnline();

  useEffect(() => {
    if (status !== 'loading') SplashScreen.hideAsync().catch(() => {});
  }, [status]);

  if (status === 'loading') return <View style={{ flex: 1, backgroundColor: t.bg }} />;

  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <StatusBar style={t.isDark ? 'light' : 'dark'} />
      {!online ? (
        <View style={{ paddingHorizontal: 16, paddingTop: 44 }}>
          <Banner tone="warning" icon="cloud-offline" message="You're offline. Some things may be out of date, and new requests cannot be sent." />
        </View>
      ) : null}
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: t.bg },
          headerTintColor: t.textPrimary,
          headerShadowVisible: false,
          headerTitleStyle: { fontWeight: '600' },
          headerBackButtonDisplayMode: 'minimal',
          contentStyle: { backgroundColor: t.bg },
        }}
      >
        {/* Signed out */}
        <Stack.Protected guard={status === 'signedOut'}>
          <Stack.Screen name="(auth)" options={{ headerShown: false }} />
        </Stack.Protected>

        {/* Signed in but profile not finished */}
        <Stack.Protected guard={status === 'needsProfile'}>
          <Stack.Screen name="onboarding" options={{ headerShown: false }} />
        </Stack.Protected>

        {/* Signed in */}
        <Stack.Protected guard={status === 'ready'}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="doctor/[id]" options={{ title: '' }} />
          <Stack.Screen name="book/[doctorId]" options={{ title: 'Book a visit' }} />
          <Stack.Screen name="booking/[id]" options={{ title: 'Appointment' }} />
          <Stack.Screen name="visit/[id]" options={{ title: 'Visit report' }} />
          <Stack.Screen name="review/[visitId]" options={{ title: 'Rate your visit', presentation: 'modal' }} />
          <Stack.Screen name="chats/index" options={{ title: 'Messages' }} />
          <Stack.Screen name="chats/[id]" options={{ title: '' }} />
          <Stack.Screen name="favorites" options={{ title: 'Saved doctors' }} />
          <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
          <Stack.Screen name="family" options={{ title: 'Family members' }} />
          <Stack.Screen name="describe" options={{ title: 'Describe your problem' }} />
          <Stack.Screen name="emergency" options={{ title: 'Emergency help', presentation: 'modal' }} />
          <Stack.Screen name="privacy" options={{ title: 'Privacy & consent' }} />
          <Stack.Screen name="edit-profile" options={{ title: 'Edit profile' }} />
          <Stack.Screen name="location" options={{ title: 'Your location', presentation: 'modal' }} />
        </Stack.Protected>
      </Stack>
    </View>
  );
}

export default function Root() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <ThemeProvider>
          <NetworkProvider>
            <AuthProvider>
              <LocationProvider>
                <Shell />
              </LocationProvider>
            </AuthProvider>
          </NetworkProvider>
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

export { ErrorBoundary } from 'expo-router';
