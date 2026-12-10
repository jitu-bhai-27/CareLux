import http from 'http';
import { WebSocket, WebSocketServer } from 'ws';
import { authenticateToken } from '../auth/middleware';
import { q } from '../db/pool';

/**
 * In-process realtime hub (single server instance).
 * PENDING for multi-instance deployment: back this with Redis pub/sub so events reach sockets on other servers.
 */
class Hub {
  private conns = new Map<string, Set<WebSocket>>();

  add(userId: string, ws: WebSocket) {
    if (!this.conns.has(userId)) this.conns.set(userId, new Set());
    this.conns.get(userId)!.add(ws);
  }
  remove(userId: string, ws: WebSocket) {
    const set = this.conns.get(userId);
    set?.delete(ws);
    if (set && set.size === 0) this.conns.delete(userId);
  }
  isOnline(userId: string) {
    return (this.conns.get(userId)?.size ?? 0) > 0;
  }
  emit(userId: string, event: { type: string; [k: string]: unknown }) {
    const set = this.conns.get(userId);
    if (!set) return;
    const data = JSON.stringify(event);
    for (const ws of set) if (ws.readyState === WebSocket.OPEN) ws.send(data);
  }
}

export const hub = new Hub();

/** Mark everything waiting for this user as delivered and tell the senders. */
export async function markDelivered(userId: string) {
  const rows = await q<{ message_id: string; conversation_id: string; sender_id: string }>(
    `UPDATE message_receipts rc SET delivered_at = now()
       FROM messages m
      WHERE rc.message_id = m.id AND rc.user_id = $1 AND rc.delivered_at IS NULL
     RETURNING rc.message_id, m.conversation_id, m.sender_id`,
    [userId],
  );
  const bySender = new Map<string, { conversation_id: string; message_ids: string[] }[]>();
  for (const r of rows) {
    const list = bySender.get(r.sender_id) ?? [];
    let g = list.find((x) => x.conversation_id === r.conversation_id);
    if (!g) list.push((g = { conversation_id: r.conversation_id, message_ids: [] }));
    g.message_ids.push(r.message_id);
    bySender.set(r.sender_id, list);
  }
  for (const [sender, groups] of bySender) {
    for (const g of groups) hub.emit(sender, { type: 'message.receipt', status: 'delivered', ...g });
  }
}

export function attachWs(server: http.Server) {
  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });

  wss.on('connection', (ws) => {
    let userId: string | null = null;
    // Must authenticate within 10 seconds; tokens are never put in the URL.
    const timer = setTimeout(() => {
      if (!userId) ws.close(4401, 'auth timeout');
    }, 10_000);

    ws.on('message', async (raw) => {
      let msg: any;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      try {
        if (msg.type === 'auth' && !userId) {
          const u = await authenticateToken(String(msg.token ?? ''));
          userId = u.id;
          clearTimeout(timer);
          hub.add(userId, ws);
          ws.send(JSON.stringify({ type: 'auth.ok' }));
          await markDelivered(userId);
        } else if (msg.type === 'typing' && userId) {
          const conv = await q<{ patient_id: string; doctor_id: string }>(
            `SELECT patient_id, doctor_id FROM conversations WHERE id=$1 AND (patient_id=$2 OR doctor_id=$2)`,
            [String(msg.conversation_id), userId],
          );
          if (conv[0]) {
            const other = conv[0].patient_id === userId ? conv[0].doctor_id : conv[0].patient_id;
            hub.emit(other, { type: 'typing', conversation_id: msg.conversation_id, typing: !!msg.typing });
          }
        } else if (msg.type === 'ping') {
          ws.send(JSON.stringify({ type: 'pong' }));
        }
      } catch {
        if (!userId) ws.close(4401, 'unauthorized');
      }
    });

    ws.on('close', () => {
      clearTimeout(timer);
      if (userId) {
        hub.remove(userId, ws);
        if (!hub.isOnline(userId)) q(`UPDATE users SET last_seen_at = now() WHERE id=$1`, [userId]).catch(() => {});
      }
    });
  });
  return wss;
}
