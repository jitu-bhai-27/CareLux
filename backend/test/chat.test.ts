import crypto from 'crypto';
import http from 'http';
import { AddressInfo } from 'net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { app, api, auth, book, createDoctor, loginPatient, q, q1, Session, tokenFor } from './helpers';
import { attachWs } from '../src/realtime/hub';

const cid = () => crypto.randomUUID();
const bearer = (t: string) => ({ authorization: `Bearer ${t}` });

async function open(p: Session, doctorId: string) {
  const r = await api().post('/conversations').set(auth(p)).send({ doctor_id: doctorId });
  return r.body.id as string;
}
const send = (token: string, conv: string, body: object) =>
  api().post(`/conversations/${conv}/messages`).set(bearer(token)).send({ client_msg_id: cid(), ...body });

describe('chat rules', () => {
  let p: Session;
  beforeAll(async () => { p = await loginPatient('Chatty Patient'); });

  it('a patient can message any listed doctor; the chat starts pending with a 1 text + 1 attachment limit', async () => {
    const d = await createDoctor();
    const r = await api().post('/conversations').set(auth(p)).send({ doctor_id: d.id });
    expect(r.status).toBe(201);
    expect(r.body.state).toBe('pending');
    expect((await send(p.token, r.body.id, { type: 'text', body: 'Hello doctor' })).status).toBe(201);
    const second = await send(p.token, r.body.id, { type: 'text', body: 'Are you there??' });
    expect(second.status).toBe(429);
    expect(second.body.error.code).toBe('waiting_for_doctor');
  });

  it('the pending limit holds under concurrent sends', async () => {
    const d = await createDoctor();
    const id = await open(p, d.id);
    const results = await Promise.all([1, 2, 3, 4].map((i) => send(p.token, id, { type: 'text', body: `m${i}` })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  });

  it('a doctor reply activates the chat and removes the limit', async () => {
    const d = await createDoctor();
    const id = await open(p, d.id);
    await send(p.token, id, { type: 'text', body: 'Hi' });
    expect((await send(d.token, id, { type: 'text', body: 'Hello, how can I help?' })).status).toBe(201);
    expect((await q1(`SELECT state FROM conversations WHERE id=$1`, [id]))!.state).toBe('active');
    for (let i = 0; i < 3; i++) expect((await send(p.token, id, { type: 'text', body: `follow up ${i}` })).status).toBe(201);
  });

  it('a doctor can accept or decline; a declined chat is closed', async () => {
    const d = await createDoctor();
    const id = await open(p, d.id);
    await send(p.token, id, { type: 'text', body: 'Hi' });
    expect((await api().post(`/conversations/${id}/decline`).set(bearer(d.token))).status).toBe(200);
    expect((await send(p.token, id, { type: 'text', body: 'again' })).body.error.code).toBe('conversation_closed');
    expect((await api().post(`/conversations/${id}/accept`).set(bearer(d.token))).status).toBe(409);
    expect((await api().post(`/conversations/${id}/accept`).set(auth(p))).status).toBe(403); // patients cannot decide
  });

  it('a doctor cannot start a chat with a stranger, but can once a booking exists', async () => {
    const d = await createDoctor();
    const patient = await loginPatient('Stranger Patient');
    const no = await api().post('/conversations').set(bearer(d.token)).send({ patient_id: patient.id });
    expect(no.status).toBe(403);
    expect(no.body.error.code).toBe('no_relationship');
    await book(patient, d.id);
    const yes = await api().post('/conversations').set(bearer(d.token)).send({ patient_id: patient.id });
    expect(yes.status).toBe(201);
    expect(yes.body.state).toBe('active');
  });

  it('opening the same conversation twice returns the same one', async () => {
    const d = await createDoctor();
    const a = await open(p, d.id);
    const b = await open(p, d.id);
    expect(a).toBe(b);
  });

  it('cannot read, send to, or list someone else\'s conversation', async () => {
    const d = await createDoctor();
    const id = await open(p, d.id);
    await send(p.token, id, { type: 'text', body: 'private' });
    const intruder = await loginPatient('Intruder');
    const otherDoc = await createDoctor();
    expect((await api().get(`/conversations/${id}/messages`).set(auth(intruder))).status).toBe(404);
    expect((await send(intruder.token, id, { type: 'text', body: 'x' })).status).toBe(404);
    expect((await api().get(`/conversations/${id}/messages`).set(bearer(otherDoc.token))).status).toBe(404);
    expect((await api().get('/conversations').set(auth(intruder))).body.items).toHaveLength(0);
  });

  it('admins have no access to chat endpoints', async () => {
    const admin = (await q1<{ id: string }>(`INSERT INTO users (role, email) VALUES ('admin', $1) RETURNING id`, [`a${cid()}@t.invalid`]))!.id;
    const t = await tokenFor(admin, 'admin');
    expect((await api().get('/conversations').set(bearer(t))).status).toBe(403);
  });

  it('retrying a send with the same client_msg_id does not duplicate', async () => {
    const d = await createDoctor();
    const id = await open(p, d.id);
    const body = { client_msg_id: 'retry-key-0001', type: 'text', body: 'once only' };
    const a = await api().post(`/conversations/${id}/messages`).set(auth(p)).send(body);
    const b = await api().post(`/conversations/${id}/messages`).set(auth(p)).send(body);
    expect(a.status).toBe(201);
    expect(b.status).toBe(200);
    expect(b.body.id).toBe(a.body.id);
    expect(await q(`SELECT 1 FROM messages WHERE conversation_id=$1`, [id])).toHaveLength(1);
  });
});

describe('chat features', () => {
  let p: Session, d: { id: string; token: string }, conv: string;
  beforeAll(async () => {
    p = await loginPatient('Feature Patient');
    d = await createDoctor({ name: 'Dr Features' });
    conv = await open(p, d.id);
    await send(p.token, conv, { type: 'text', body: 'Hi doctor' });
    await send(d.token, conv, { type: 'text', body: 'Hello' }); // activates
  });

  it('delivers ticks: sent -> delivered -> read', async () => {
    const m = await send(p.token, conv, { type: 'text', body: 'tick test' });
    expect(m.body.status).toBe('sent');
    await api().get(`/conversations/${conv}/messages`).set(bearer(d.token)); // loading = delivered
    const mid = await api().get(`/conversations/${conv}/messages`).set(auth(p));
    expect(mid.body.items.find((x: any) => x.id === m.body.id).status).toBe('delivered');
    await api().post(`/conversations/${conv}/read`).set(bearer(d.token)).send({});
    const after = await api().get(`/conversations/${conv}/messages`).set(auth(p));
    expect(after.body.items.find((x: any) => x.id === m.body.id).status).toBe('read');
  });

  it('counts unread per conversation and clears on read', async () => {
    await send(d.token, conv, { type: 'text', body: 'unread one' });
    await send(d.token, conv, { type: 'text', body: 'unread two' });
    const before = (await api().get('/conversations').set(auth(p))).body.items.find((c: any) => c.id === conv);
    expect(before.unread).toBe(3); // doctor's activation 'Hello' + two new messages
    expect(before.other_name).toBe('Dr Features');
    await api().post(`/conversations/${conv}/read`).set(auth(p)).send({});
    expect((await api().get('/conversations').set(auth(p))).body.items.find((c: any) => c.id === conv).unread).toBe(0);
  });

  it('replies, forwards, edits, searches and paginates', async () => {
    const base = await send(p.token, conv, { type: 'text', body: 'original thought' });
    const reply = await send(d.token, conv, { type: 'text', body: 'replying', reply_to_id: base.body.id });
    expect(reply.body.reply_to).toMatchObject({ id: base.body.id, body: 'original thought' });

    const d2 = await createDoctor();
    const c2 = await open(p, d2.id);
    const fwd = await api().post(`/conversations/${c2}/messages`).set(auth(p)).send({ client_msg_id: cid(), forward_of: base.body.id });
    expect(fwd.status).toBe(201);
    expect(fwd.body).toMatchObject({ forwarded: true, body: 'original thought' });

    const edited = await api().patch(`/messages/${base.body.id}`).set(auth(p)).send({ body: 'edited thought' });
    expect(edited.body).toMatchObject({ body: 'edited thought', edited: true });
    expect((await api().patch(`/messages/${base.body.id}`).set(bearer(d.token)).send({ body: 'not mine' })).status).toBe(404);
    await q(`UPDATE messages SET sent_at = now() - interval '20 minutes' WHERE id=$1`, [base.body.id]);
    expect((await api().patch(`/messages/${base.body.id}`).set(auth(p)).send({ body: 'too late' })).body.error.code).toBe('edit_window_closed');

    const found = await api().get(`/conversations/${conv}/messages?search=edited`).set(auth(p));
    expect(found.body.items.map((m: any) => m.id)).toEqual([base.body.id]);

    const page1 = await api().get(`/conversations/${conv}/messages?limit=3`).set(auth(p));
    expect(page1.body.items).toHaveLength(3);
    const page2 = await api().get(`/conversations/${conv}/messages?limit=3&before=${page1.body.items.at(-1).id}`).set(auth(p));
    expect(page2.body.items.length).toBeGreaterThan(0);
    const ids1 = new Set(page1.body.items.map((m: any) => m.id));
    expect(page2.body.items.every((m: any) => !ids1.has(m.id))).toBe(true);
  });

  it('cannot forward a message you cannot see', async () => {
    const other = await loginPatient('Other Forwarder');
    const d3 = await createDoctor();
    const c3 = await open(other, d3.id);
    const m = await send(p.token, conv, { type: 'text', body: 'secret to this chat' });
    const r = await api().post(`/conversations/${c3}/messages`).set(auth(other)).send({ client_msg_id: cid(), forward_of: m.body.id });
    expect(r.status).toBe(404);
  });

  it('deletes for me (only me) and for everyone (sender only, content erased)', async () => {
    const m = await send(p.token, conv, { type: 'text', body: 'to delete' });
    await api().post(`/messages/${m.body.id}/delete`).set(bearer(d.token)).send({ scope: 'me' });
    expect((await api().get(`/conversations/${conv}/messages`).set(bearer(d.token))).body.items.some((x: any) => x.id === m.body.id)).toBe(false);
    expect((await api().get(`/conversations/${conv}/messages`).set(auth(p))).body.items.some((x: any) => x.id === m.body.id)).toBe(true);

    expect((await api().post(`/messages/${m.body.id}/delete`).set(bearer(d.token)).send({ scope: 'everyone' })).status).toBe(403);
    expect((await api().post(`/messages/${m.body.id}/delete`).set(auth(p)).send({ scope: 'everyone' })).status).toBe(200);
    const row = await q1(`SELECT body FROM messages WHERE id=$1`, [m.body.id]);
    expect(row!.body).toBeNull();
    const view = (await api().get(`/conversations/${conv}/messages`).set(auth(p))).body.items.find((x: any) => x.id === m.body.id);
    expect(view).toMatchObject({ deleted: true, body: null });
  });

  it('mutes and archives per user; a new message un-archives for the recipient', async () => {
    await api().put(`/conversations/${conv}/mute`).set(auth(p)).send({ until: new Date(Date.now() + 3600_000).toISOString() });
    expect((await api().get('/conversations').set(auth(p))).body.items.find((c: any) => c.id === conv).muted).toBe(true);
    await api().put(`/conversations/${conv}/archive`).set(auth(p)).send({ archived: true });
    expect((await api().get('/conversations').set(auth(p))).body.items.find((c: any) => c.id === conv)).toBeUndefined();
    expect((await api().get('/conversations?archived=true').set(auth(p))).body.items.some((c: any) => c.id === conv)).toBe(true);
    await send(d.token, conv, { type: 'text', body: 'ping' });
    expect((await api().get('/conversations').set(auth(p))).body.items.some((c: any) => c.id === conv)).toBe(true);
  });

  it('notifications carry no message content and are skipped while muted', async () => {
    const p2 = await loginPatient('Noti Patient');
    const d2 = await createDoctor();
    const id = await open(p2, d2.id);
    await send(p2.token, id, { type: 'text', body: 'my blood sugar is very high' });
    const n = await q(`SELECT title, body FROM notifications WHERE user_id=$1 AND type='chat_message'`, [d2.id]);
    expect(n).toHaveLength(1);
    expect(JSON.stringify(n)).not.toMatch(/blood sugar/);
    await q(`UPDATE conversation_members SET muted_until = now() + interval '1 hour' WHERE conversation_id=$1 AND user_id=$2`, [id, p2.id]);
    await send(d2.token, id, { type: 'text', body: 'reply while patient muted' });
    expect(await q(`SELECT 1 FROM notifications WHERE user_id=$1 AND type='chat_message'`, [p2.id])).toHaveLength(0);
  });
});

describe('blocking and reporting', () => {
  it('blocking stops messages in both directions and hides nothing else', async () => {
    const p = await loginPatient('Blocker');
    const d = await createDoctor();
    const id = await open(p, d.id);
    await send(p.token, id, { type: 'text', body: 'hello' });
    await send(d.token, id, { type: 'text', body: 'hi' });
    expect((await api().post('/blocks').set(bearer(d.token)).send({ user_id: p.id })).status).toBe(200);
    expect((await send(p.token, id, { type: 'text', body: 'still there?' })).body.error.code).toBe('cannot_message');
    expect((await send(d.token, id, { type: 'text', body: 'sorry' })).body.error.code).toBe('cannot_message');
    expect((await api().post('/conversations').set(auth(p)).send({ doctor_id: d.id })).status).toBe(403);
    expect((await api().get('/blocks').set(bearer(d.token))).body.items).toHaveLength(1);
    await api().delete(`/blocks/${p.id}`).set(bearer(d.token));
    expect((await send(p.token, id, { type: 'text', body: 'back' })).status).toBe(201);
    expect((await api().post('/blocks').set(auth(p)).send({ user_id: p.id })).status).toBe(400);
  });

  it('reports only things you are part of, and de-duplicates open reports', async () => {
    const p = await loginPatient('Reporter');
    const d = await createDoctor();
    const id = await open(p, d.id);
    const m = await send(p.token, id, { type: 'text', body: 'offensive' });
    const r = await api().post('/reports').set(bearer(d.token)).send({ target_type: 'message', target_id: m.body.id, reason: 'Abusive language' });
    expect(r.status).toBe(201);
    const dup = await api().post('/reports').set(bearer(d.token)).send({ target_type: 'message', target_id: m.body.id, reason: 'Abusive language' });
    expect(dup.body.duplicate).toBe(true);
    const outsider = await loginPatient('Outsider');
    expect((await api().post('/reports').set(auth(outsider)).send({ target_type: 'conversation', target_id: id, reason: 'nosy' })).status).toBe(404);
    expect((await api().post('/reports').set(auth(outsider)).send({ target_type: 'message', target_id: m.body.id, reason: 'nosy' })).status).toBe(404);
  });
});

describe('attachments', () => {
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const upload = (token: string, buf: Buffer, name: string, type: string) =>
    api().post('/attachments').set(bearer(token)).attach('file', buf, { filename: name, contentType: type });

  it('accepts a real image, delivers it only to chat members, and uses it in a message', async () => {
    const p = await loginPatient('Uploader');
    const d = await createDoctor();
    const id = await open(p, d.id);
    const up = await upload(p.token, png, 'rash.png', 'image/png');
    expect(up.status).toBe(201);
    expect(up.body.kind).toBe('image');
    // not visible in a chat until sent...
    expect((await api().get(`/attachments/${up.body.id}`).set(bearer(d.token))).status).toBe(404);
    const m = await send(p.token, id, { type: 'image', attachment_id: up.body.id });
    expect(m.status).toBe(201);
    expect(m.body.attachment.id).toBe(up.body.id);
    // ...then the doctor can fetch it, a stranger cannot
    const got = await api().get(`/attachments/${up.body.id}`).set(bearer(d.token));
    expect(got.status).toBe(200);
    expect(got.headers['cache-control']).toBe('private, no-store');
    expect(got.headers['x-content-type-options']).toBe('nosniff');
    const stranger = await loginPatient('Stranger2');
    expect((await api().get(`/attachments/${up.body.id}`).set(auth(stranger))).status).toBe(404);
    expect((await api().get(`/attachments/${up.body.id}`)).status).toBe(401);
    // deleted for everyone: recipient can no longer fetch it
    await api().post(`/messages/${m.body.id}/delete`).set(auth(p)).send({ scope: 'everyone' });
    expect((await api().get(`/attachments/${up.body.id}`).set(bearer(d.token))).status).toBe(404);
  });

  it('rejects disallowed types, disguised files and attachments owned by someone else', async () => {
    const p = await loginPatient('Uploader2');
    const d = await createDoctor();
    const id = await open(p, d.id);
    expect((await upload(p.token, Buffer.from('MZ evil'), 'run.exe', 'application/x-msdownload')).status).toBe(415);
    expect((await upload(p.token, Buffer.from('<script>alert(1)</script>'), 'x.png', 'image/png')).body.error.code).toBe('content_mismatch');
    expect((await upload(p.token, Buffer.from('hello'), 'x.pdf', 'application/pdf')).body.error.code).toBe('content_mismatch');
    const mine = await upload(p.token, png, 'ok.png', 'image/png');
    // type mismatch between message and file
    expect((await send(p.token, id, { type: 'voice', attachment_id: mine.body.id })).body.error.code).toBe('type_mismatch');
    // someone else's upload cannot be attached
    const other = await loginPatient('Uploader3');
    expect((await send(other.token, await open(other, d.id), { type: 'image', attachment_id: mine.body.id })).status).toBe(404);
  });

  it('rejects an oversize file', async () => {
    const p = await loginPatient('Uploader4');
    const big = Buffer.concat([Buffer.from('%PDF'), Buffer.alloc(26 * 1024 * 1024)]);
    expect((await upload(p.token, big, 'big.pdf', 'application/pdf')).status).toBe(413);
  });
});

describe('realtime (websocket)', () => {
  let server: http.Server, port: number;
  beforeAll(async () => {
    server = http.createServer(app);
    attachWs(server);
    await new Promise<void>((r) => server.listen(0, r));
    port = (server.address() as AddressInfo).port;
  });
  afterAll(() => { server.close(); });

  const connect = () => new Promise<WebSocket>((res, rej) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    ws.on('open', () => res(ws));
    ws.on('error', rej);
  });
  const nextOfType = (ws: WebSocket, type: string) => new Promise<any>((res, rej) => {
    const t = setTimeout(() => rej(new Error(`timeout waiting for ${type}`)), 4000);
    ws.on('message', (raw) => { const m = JSON.parse(String(raw)); if (m.type === type) { clearTimeout(t); res(m); } });
  });

  it('rejects a bad token, then pushes messages, typing and read receipts live', async () => {
    const bad = await connect();
    const closed = new Promise<number>((r) => bad.on('close', (c) => r(c)));
    bad.send(JSON.stringify({ type: 'auth', token: 'garbage' }));
    expect(await closed).toBe(4401);

    const p = await loginPatient('Live Patient');
    const d = await createDoctor();
    const id = await open(p, d.id);
    const wsDoc = await connect();
    const authed = nextOfType(wsDoc, 'auth.ok');
    wsDoc.send(JSON.stringify({ type: 'auth', token: d.token }));
    await authed;

    const incoming = nextOfType(wsDoc, 'message.new');
    const sent = await send(p.token, id, { type: 'text', body: 'live hello' });
    const evt = await incoming;
    expect(evt.message.body).toBe('live hello');
    expect(evt.message.mine).toBe(false);
    // doctor was online -> delivered immediately
    const mine = (await api().get(`/conversations/${id}/messages`).set(auth(p))).body.items.find((x: any) => x.id === sent.body.id);
    expect(mine.status).toBe('delivered');

    const wsPat = await connect();
    const authed2 = nextOfType(wsPat, 'auth.ok');
    wsPat.send(JSON.stringify({ type: 'auth', token: p.token }));
    await authed2;
    const typing = nextOfType(wsPat, 'typing');
    wsDoc.send(JSON.stringify({ type: 'typing', conversation_id: id, typing: true }));
    expect((await typing).typing).toBe(true);

    const receipt = nextOfType(wsPat, 'message.receipt');
    await api().post(`/conversations/${id}/read`).set(bearer(d.token)).send({});
    expect((await receipt).status).toBe('read');
    wsDoc.close(); wsPat.close();
  });
});

describe('triage and booking safety', () => {
  it('does not leak existence of unrelated data via errors', async () => {
    const p = await loginPatient('Prober');
    const r = await api().get(`/conversations/${crypto.randomUUID()}/messages`).set(auth(p));
    expect(r.status).toBe(404);
    expect(JSON.stringify(r.body)).not.toMatch(/SELECT|pg_|stack/i);
  });
});
