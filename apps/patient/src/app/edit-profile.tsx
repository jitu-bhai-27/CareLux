import { router } from 'expo-router';
import React from 'react';
import { ProfileForm } from '@/components/ProfileForm';
import { useAuth } from '@/state/auth';

export default function EditProfile() {
  const { profile } = useAuth();
  return <ProfileForm initial={profile} submitLabel="Save changes" onDone={() => router.back()} />;
}
