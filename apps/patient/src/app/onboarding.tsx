import React from 'react';
import { Stack } from 'expo-router';
import { ProfileForm } from '@/components/ProfileForm';
import { useAuth } from '@/state/auth';

export default function Onboarding() {
  const { profile } = useAuth();
  return (
    <>
      <Stack.Screen options={{ headerShown: true, title: 'Complete your profile', headerBackVisible: false }} />
      {/* On save the auth gate moves the user into the app. */}
      <ProfileForm initial={profile} submitLabel="Save and continue" intro="Doctors see your name when you book. You can add family members later." />
    </>
  );
}
