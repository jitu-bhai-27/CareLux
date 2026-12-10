import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError } from '@/api/client';

export interface Profile {
  id: string;
  phone: string;
  full_name: string;
  date_of_birth: string | null;
  gender: string | null;
  default_address: any | null;
  hide_last_seen: boolean;
  profile_complete: boolean;
}

type Status = 'loading' | 'signedOut' | 'needsProfile' | 'ready';

interface AuthCtx {
  status: Status;
  profile: Profile | null;
  requestOtp: (phone: string) => Promise<{ dev_otp?: string }>;
  verifyOtp: (phone: string, code: string) => Promise<void>;
  reloadProfile: () => Promise<void>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<AuthCtx>(null as never);
export const useAuth = () => useContext(Ctx);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [status, setStatus] = useState<Status>('loading');
  const [profile, setProfile] = useState<Profile | null>(null);
  const bootstrapped = useRef(false);

  const loadProfile = useCallback(async () => {
    const p = await api.get<Profile>('/me');
    setProfile(p);
    setStatus(p.profile_complete ? 'ready' : 'needsProfile');
  }, []);

  useEffect(() => {
    if (bootstrapped.current) return;
    bootstrapped.current = true;
    api.onSessionEnded = () => { setProfile(null); setStatus('signedOut'); };
    (async () => {
      const has = await api.init();
      if (!has) return setStatus('signedOut');
      try {
        await loadProfile();
      } catch (e) {
        // Offline at launch must not log the user out: keep the session and retry from the UI.
        if (e instanceof ApiError && e.isNetwork) return setStatus('ready');
        setStatus('signedOut');
      }
    })();
  }, [loadProfile]);

  const value = useMemo<AuthCtx>(() => ({
    status, profile,
    requestOtp: (phone) => api.request('POST', '/auth/otp/request', { body: { phone }, auth: false }),
    verifyOtp: async (phone, code) => {
      const r = await api.request('POST', '/auth/otp/verify', { body: { phone, code, device: { platform: 'android' } }, auth: false });
      await api.setTokens(r);
      await loadProfile();
    },
    reloadProfile: loadProfile,
    signOut: async () => {
      try { await api.post('/auth/logout'); } catch { /* best effort: the local session is cleared regardless */ }
      await api.clear();
      setProfile(null);
      setStatus('signedOut');
    },
  }), [status, profile, loadProfile]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
