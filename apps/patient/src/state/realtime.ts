import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { api } from '@/api/client';

export type RtEvent = { type: string; [k: string]: any };
type Listener = (e: RtEvent) => void;

/**
 * One shared WebSocket for the whole app.
 * - Authenticates with a first message (the token never appears in a URL).
 * - Reconnects with backoff and when the app returns to the foreground.
 * - If the server rejects the token (4401) it first makes one authenticated call, which refreshes the token, then reconnects.
 * - Closes when nobody is listening.
 */
class Realtime {
  private ws: WebSocket | null = null;
  private listeners = new Set<Listener>();
  private retry = 0;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private ping: ReturnType<typeof setInterval> | null = null;
  private wanted = false;
  private authed = false;

  private url() {
    return `${api.baseUrl.replace(/^http/, 'ws')}/ws`;
  }

  subscribe(l: Listener) {
    this.listeners.add(l);
    this.wanted = true;
    if (!this.ws) this.connect();
    return () => {
      this.listeners.delete(l);
      if (this.listeners.size === 0) this.close();
    };
  }

  send(msg: RtEvent) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.authed) this.ws.send(JSON.stringify(msg));
  }

  reconnectNow() {
    if (this.wanted && (!this.ws || this.ws.readyState === WebSocket.CLOSED)) { this.retry = 0; this.connect(); }
  }

  private connect() {
    const token = api.accessToken;
    if (!token || this.ws) return;
    const ws = new WebSocket(this.url());
    this.ws = ws;
    this.authed = false;
    ws.onopen = () => ws.send(JSON.stringify({ type: 'auth', token }));
    ws.onmessage = (ev) => {
      let m: RtEvent;
      try { m = JSON.parse(String(ev.data)); } catch { return; }
      if (m.type === 'auth.ok') {
        this.authed = true;
        this.retry = 0;
        this.ping = setInterval(() => this.send({ type: 'ping' }), 25000);
        this.emit({ type: 'rt.connected' });
        return;
      }
      this.emit(m);
    };
    ws.onclose = async (ev) => {
      if (this.ping) { clearInterval(this.ping); this.ping = null; }
      this.ws = null;
      this.authed = false;
      this.emit({ type: 'rt.disconnected' });
      if (!this.wanted) return;
      if (ev.code === 4401) {
        try { await api.get('/me'); } catch { /* session ended: onSessionEnded handles sign-out */ }
      }
      const delay = Math.min(30000, 1000 * 2 ** this.retry++);
      this.timer = setTimeout(() => this.connect(), delay);
    };
    ws.onerror = () => { /* onclose follows */ };
  }

  private emit(e: RtEvent) { this.listeners.forEach((l) => l(e)); }

  private close() {
    this.wanted = false;
    if (this.timer) clearTimeout(this.timer);
    if (this.ping) clearInterval(this.ping);
    this.ws?.close();
    this.ws = null;
  }
}

export const realtime = new Realtime();

/** Subscribe for the lifetime of a component. The handler may change between renders. */
export function useRealtime(handler: Listener) {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const off = realtime.subscribe((e) => ref.current(e));
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') realtime.reconnectNow(); });
    return () => { off(); sub.remove(); };
  }, []);
}
