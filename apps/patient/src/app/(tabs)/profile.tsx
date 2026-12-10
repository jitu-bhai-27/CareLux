import { router } from 'expo-router';
import React, { useState } from 'react';
import { View } from 'react-native';
import { Avatar, Card, ConfirmDialog, Divider, Row, Screen, Text } from '@/components/ui';
import { TabHeader } from '@/components/TabHeader';
import { useAuth } from '@/state/auth';
import { useTheme } from '@/theme/ThemeProvider';
import { spacing } from '@/theme/tokens';

export default function Profile() {
  const t = useTheme();
  const { profile, signOut } = useAuth();
  const [confirm, setConfirm] = useState(false);
  return (
    <View style={{ flex: 1, backgroundColor: t.bg }}>
      <TabHeader title="Profile" />
      <Screen>
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.lg, marginBottom: spacing.lg }}>
          <Avatar name={profile?.full_name || 'You'} dim={64} />
          <View style={{ flex: 1 }}>
            <Text variant="heading">{profile?.full_name}</Text>
            <Text variant="caption" color="secondary">{profile?.phone}</Text>
          </View>
        </Card>
        <Card style={{ paddingVertical: spacing.sm }}>
          <Row icon="create-outline" label="Edit profile" onPress={() => router.push('/edit-profile')} />
          <Divider />
          <Row icon="people-outline" label="Family members" value="Book visits for relatives" onPress={() => router.push('/family')} />
          <Divider />
          <Row icon="heart-outline" label="Saved doctors" onPress={() => router.push('/favorites')} />
          <Divider />
          <Row icon="chatbubbles-outline" label="Messages" onPress={() => router.push('/chats')} />
          <Divider />
          <Row icon="location-outline" label="My location" onPress={() => router.push('/location')} />
        </Card>
        <Card style={{ paddingVertical: spacing.sm, marginTop: spacing.lg }}>
          <Row icon="shield-checkmark-outline" label="Privacy and consent" onPress={() => router.push('/privacy')} />
          <Divider />
          <Row icon="medkit-outline" label="Emergency help" onPress={() => router.push('/emergency')} />
          <Divider />
          <Row icon="log-out-outline" label="Sign out" danger onPress={() => setConfirm(true)} />
        </Card>
        <Text variant="caption" color="secondary" style={{ textAlign: 'center', marginTop: spacing.xl }}>CareLux 0.1.0 · Not an emergency service</Text>
      </Screen>
      <ConfirmDialog visible={confirm} title="Sign out?" message="You will need your phone number to sign in again." confirmLabel="Sign out" destructive onConfirm={async () => { setConfirm(false); await signOut(); }} onCancel={() => setConfirm(false)} />
    </View>
  );
}
