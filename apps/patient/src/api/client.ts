/**
 * API client.
 * - Tokens live in the platform secure store (Keychain / Keystore), never in AsyncStorage.
 * - A 401 triggers exactly one refresh shared by all in-flight requests (single-flight), then one retry.
 * - If refresh fails the session is cleared and the app is sent to sign-in via onSessionEnded.
 * - Errors are normalised so screens can show a message without knowing the transport.
 */
import Constants from 'expo-constants';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: { path: string; message: string }[]) {
    super(message);
  }
  get isNetwork() {
    return this.status === 0;
  }
}

export interface Tokens {
  access: string;
  refresh: string;
}

export interface TokenStore {
  load(): Promise<Tokens | null>;
  save(t: Tokens): Promise<void>;
  clear(): Promise<void>;
}

const KEY = 'carelux.tokens.v1';

export const secureTokenStore: TokenStore = {
  async load() {
    try {
      const raw = await SecureStore.getItemAsync(KEY);
      return raw ? (JSON.parse(raw) as Tokens) : null;
    } catch {
      return null;
    }
  },
  async save(t) {
    await SecureStore.setItemAsync(KEY, JSON.stringify(t));
  },
  async clear() {
    try {
      await SecureStore.deleteItemAsync(KEY);
    } catch {
      /* nothing stored */
    }
  },
};

export function resolveBaseUrl(): string {
  const fromEnv = process.env.EXPO_PUBLIC_API_URL;
  if (fromEnv) return fromEnv.replace(/\/$/, '');
  const extra = (Constants.expoConfig?.extra ?? {}) as { apiUrl?: string };
  if (extra.apiUrl) return extra.apiUrl.replace(/\/$/, '');
  // Android emulator reaches the host machine at 10.0.2.2.
  return Platform.OS === 'android' ? 'http://10.0.2.2:4000' : 'http://localhost:4000';
}

type Fetch = typeof fetch;

export class ApiClient {
  private tokens: Tokens | null = null;
  private loaded = false;
  private refreshing: Promise<boolean> | null = null;
  onSessionEnded: () => void = () => {};

  constructor(
    public baseUrl: string,
    private store: TokenStore,
    private fetchImpl: Fetch = (...a) => fetch(...a),
    private timeoutMs = 20000,
  ) {}

  async init(): Promise<boolean> {
    this.tokens = await this.store.load();
    this.loaded = true;
    return !!this.tokens;
  }

  get hasSession() {
    return !!this.tokens;
  }

  get accessToken() {
    return this.tokens?.access ?? null;
  }

  async setTokens(t: { access_token: string; refresh_token: string }) {
    this.tokens = { access: t.access_token, refresh: t.refresh_token };
    this.loaded = true;
    await this.store.save(this.tokens);
  }

  async clear() {
    this.tokens = null;
    await this.store.clear();
  }

  private async raw(method: string, path: string, opts: { body?: unknown; headers?: Record<string, string>; auth?: boolean; form?: FormData } = {}) {
    const headers: Record<string, string> = { Accept: 'application/json', ...(opts.headers ?? {}) };
    if (opts.body !== undefined) headers['Content-Type'] = 'application/json';
    if (opts.auth !== false && this.tokens) headers.Authorization = `Bearer ${this.tokens.access}`;
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.timeoutMs);
    try {
      return await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: opts.form ?? (opts.body !== undefined ? JSON.stringify(opts.body) : undefined),
        signal: ctrl.signal,
      });
    } catch {
      throw new ApiError(0, 'network', 'Cannot reach CareLux. Check your internet connection and try again.');
    } finally {
      clearTimeout(timer);
    }
  }

  private async refresh(): Promise<boolean> {
    if (!this.tokens) return false;
    // Single-flight: concurrent 401s wait for the same refresh.
    if (!this.refreshing) {
      const current = this.tokens.refresh;
      this.refreshing = (async () => {
        try {
          const res = await this.raw('POST', '/auth/refresh', { body: { refresh_token: current }, auth: false });
          if (!res.ok) {
            if (res.status === 401 || res.status === 403) return false;
            throw new ApiError(res.status, 'refresh_failed', 'Could not refresh session');
          }
          const j = await res.json();
          await this.setTokens(j);
          return true;
        } finally {
          setTimeout(() => (this.refreshing = null), 0);
        }
      })();
    }
    try {
      return await this.refreshing;
    } catch (e) {
      // Network trouble during refresh must not log the user out.
      if (e instanceof ApiError && (e.isNetwork || e.status >= 500)) throw e;
      return false;
    }
  }

  async request<T = any>(method: string, path: string, opts: { body?: unknown; headers?: Record<string, string>; auth?: boolean; form?: FormData } = {}): Promise<T> {
    if (!this.loaded) await this.init();
    let res = await this.raw(method, path, opts);
    if (res.status === 401 && opts.auth !== false && this.tokens) {
      const ok = await this.refresh();
      if (ok) {
        res = await this.raw(method, path, opts);
      } else {
        await this.clear();
        this.onSessionEnded();
      }
    }
    if (res.status === 204) return undefined as T;
    let json: any = null;
    try {
      json = await res.json();
    } catch {
      /* non-JSON body */
    }
    if (!res.ok) {
      const e = json?.error;
      throw new ApiError(res.status, e?.code ?? 'error', e?.message ?? 'Something went wrong. Please try again.', e?.details);
    }
    return json as T;
  }

  get = <T = any>(path: string) => this.request<T>('GET', path);
  post = <T = any>(path: string, body?: unknown, headers?: Record<string, string>) => this.request<T>('POST', path, { body: body ?? {}, headers });
  put = <T = any>(path: string, body?: unknown) => this.request<T>('PUT', path, { body: body ?? {} });
  patch = <T = any>(path: string, body?: unknown) => this.request<T>('PATCH', path, { body: body ?? {} });
  del = <T = any>(path: string) => this.request<T>('DELETE', path);

  upload<T = any>(path: string, file: { uri: string; name: string; type: string }) {
    const form = new FormData();
    form.append('file', { uri: file.uri, name: file.name, type: file.type } as any);
    return this.request<T>('POST', path, { form });
  }

  /** Authenticated download to a local file (used for the prescription PDF). */
  authHeader(): Record<string, string> {
    return this.tokens ? { Authorization: `Bearer ${this.tokens.access}` } : {};
  }
}

export const api = new ApiClient(resolveBaseUrl(), secureTokenStore);

export const newKey = () => {
  const c: any = globalThis.crypto;
  if (c?.randomUUID) return c.randomUUID() as string;
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
};
