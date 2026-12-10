import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

export interface Place {
  lat?: number;
  lng?: number;
  pin?: string;
  label: string;
  source: 'gps' | 'manual';
}

interface LocCtx {
  place: Place | null;
  permission: 'unknown' | 'granted' | 'denied';
  useGps: () => Promise<'ok' | 'denied' | 'unavailable'>;
  setPin: (pin: string) => Promise<void>;
  clear: () => Promise<void>;
}

const Ctx = createContext<LocCtx>(null as never);
export const useLocationCtx = () => useContext(Ctx);
const KEY = 'carelux.place.v1';

/**
 * Location is optional. GPS denied (or unavailable) never blocks discovery: the patient can type a PIN code.
 * Only a coarse label and coordinates are stored on the device, nothing is sent until a search runs.
 */
export function LocationProvider({ children }: { children: React.ReactNode }) {
  const [place, setPlace] = useState<Place | null>(null);
  const [permission, setPermission] = useState<LocCtx['permission']>('unknown');

  useEffect(() => {
    (async () => {
      try {
        const raw = await AsyncStorage.getItem(KEY);
        if (raw) setPlace(JSON.parse(raw));
        const p = await Location.getForegroundPermissionsAsync();
        setPermission(p.granted ? 'granted' : p.canAskAgain === false || p.status === 'denied' ? 'denied' : 'unknown');
      } catch { /* optional feature */ }
    })();
  }, []);

  const persist = useCallback(async (p: Place | null) => {
    setPlace(p);
    try {
      if (p) await AsyncStorage.setItem(KEY, JSON.stringify(p)); else await AsyncStorage.removeItem(KEY);
    } catch { /* ignore */ }
  }, []);

  const value = useMemo<LocCtx>(() => ({
    place, permission,
    useGps: async () => {
      try {
        const req = await Location.requestForegroundPermissionsAsync();
        if (!req.granted) { setPermission('denied'); return 'denied'; }
        setPermission('granted');
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        let label = 'Current location';
        let pin: string | undefined;
        try {
          const [g] = await Location.reverseGeocodeAsync(pos.coords);
          if (g) { label = [g.district ?? g.subregion, g.city].filter(Boolean).join(', ') || label; pin = g.postalCode && /^\d{6}$/.test(g.postalCode) ? g.postalCode : undefined; }
        } catch { /* label stays generic */ }
        await persist({ lat: pos.coords.latitude, lng: pos.coords.longitude, pin, label, source: 'gps' });
        return 'ok';
      } catch {
        return 'unavailable';
      }
    },
    setPin: async (pin) => persist({ pin, label: `PIN ${pin}`, source: 'manual' }),
    clear: () => persist(null),
  }), [place, permission, persist]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
