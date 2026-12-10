import { describe, expect, it } from 'vitest';
import { api, auth, createDoctor, loginPatient, newPhone, q } from './helpers';

describe('OTP login', () => {
  it('rejects a malformed phone number', async () => {
    const r = await api().post('/auth/otp/request').send({ phone: '123' });
    expect(r.status).toBe(400);
  });

  it('logs a new patient in, marks the profile incomplete, and normalises +91', async () => {
    const phone = newPhone();
    const r1 = await api().post('/auth/otp/request').send({ phone });
    expect(r1.status).toBe(200);
    const r2 = await api().post('/auth/otp/verify').send({ phone, code: r1.body.dev_otp });
    expect(r2.status).toBe(200);
    expect(r2.body.is_new_user).toBe(true);
    expect(r2.body.profile_complete).toBe(false);
    const row = await q(`SELECT phone FROM users WHERE phone = $1`, [`+91${phone}`]);
    expect(row).toHaveLength(1);
  });

  it('never stores the OTP in plain text', async () => {
    const phone = newPhone();
    const r1 = await api().post('/auth/otp/request').send({ phone });
    const rows = await q(`SELECT code_hash FROM otp_codes WHERE phone=$1`, [`+91${phone}`]);
    expect(rows[0].code_hash).not.toContain(r1.body.dev_otp);
  });

  it('rejects a wrong code and locks the code after 5 wrong attempts', async () => {
    const phone = newPhone();
    const r1 = await api().post('/auth/otp/request').send({ phone });
    const wrong = r1.body.dev_otp === '111111' ? '222222' : '111111';
    for (let i = 0; i < 5; i++) {
      expect((await api().post('/auth/otp/verify').send({ phone, code: wrong })).status).toBe(401);
    }
    // even the right code no longer works
    const r = await api().post('/auth/otp/verify').send({ phone, code: r1.body.dev_otp });
    expect(r.status).toBe(429);
  });

  it('a code works only once', async () => {
    const phone = newPhone();
    const r1 = await api().post('/auth/otp/request').send({ phone });
    expect((await api().post('/auth/otp/verify').send({ phone, code: r1.body.dev_otp })).status).toBe(200);
    expect((await api().post('/auth/otp/verify').send({ phone, code: r1.body.dev_otp })).status).toBe(401);
  });

  it('limits OTP requests per phone', async () => {
    const phone = newPhone();
    for (let i = 0; i < 3; i++) expect((await api().post('/auth/otp/request').send({ phone })).status).toBe(200);
    expect((await api().post('/auth/otp/request').send({ phone })).status).toBe(429);
  });

  it('does not let a doctor account sign in through the patient app', async () => {
    const doc = await createDoctor();
    const phone = '+919000011122';
    await q(`UPDATE users SET phone=$2 WHERE id=$1`, [doc.id, phone]);
    const r1 = await api().post('/auth/otp/request').send({ phone });
    const r2 = await api().post('/auth/otp/verify').send({ phone, code: r1.body.dev_otp });
    expect(r2.status).toBe(403);
    expect(r2.body.error.code).toBe('wrong_app');
  });
});

describe('sessions and tokens', () => {
  it('requires authentication', async () => {
    expect((await api().get('/me')).status).toBe(401);
    expect((await api().get('/me').set('authorization', 'Bearer nonsense')).status).toBe(401);
  });

  it('rotates the refresh token and detects reuse of an old one', async () => {
    const s = await loginPatient();
    const r1 = await api().post('/auth/refresh').send({ refresh_token: s.refresh });
    expect(r1.status).toBe(200);
    expect(r1.body.refresh_token).not.toBe(s.refresh);
    // new token works
    expect((await api().post('/auth/refresh').send({ refresh_token: r1.body.refresh_token })).status).toBe(200);
    // replaying the first (already rotated) token ends every session
    const replay = await api().post('/auth/refresh').send({ refresh_token: s.refresh });
    expect(replay.status).toBe(401);
    expect((await api().get('/me').set(auth(s))).status).toBe(401);
  });

  it('logout invalidates the access token immediately', async () => {
    const s = await loginPatient();
    expect((await api().get('/me').set(auth(s))).status).toBe(200);
    await api().post('/auth/logout').set(auth(s));
    expect((await api().get('/me').set(auth(s))).status).toBe(401);
  });

  it('a suspended account is locked out immediately', async () => {
    const s = await loginPatient();
    await q(`UPDATE users SET status='suspended' WHERE id=$1`, [s.id]);
    expect((await api().get('/me').set(auth(s))).status).toBe(401);
  });

  it('lets a patient end another device session', async () => {
    const s = await loginPatient();
    const other = await api().post('/auth/otp/request').send({ phone: s.phone });
    const v = await api().post('/auth/otp/verify').send({ phone: s.phone, code: other.body.dev_otp, device: { name: 'tablet' } });
    const list = await api().get('/me/sessions').set(auth(s));
    expect(list.body.items.length).toBeGreaterThanOrEqual(2);
    const target = list.body.items.find((x: any) => !x.current);
    expect((await api().delete(`/me/sessions/${target.id}`).set(auth(s))).status).toBe(200);
    expect((await api().get('/me').set({ authorization: `Bearer ${v.body.access_token}` })).status).toBe(401);
  });

  it('a doctor token cannot use patient endpoints', async () => {
    const doc = await createDoctor();
    const r = await api().get('/me').set({ authorization: `Bearer ${doc.token}` });
    expect(r.status).toBe(403);
  });
});

describe('profile and family', () => {
  it('saves the profile and family members, scoped to the owner', async () => {
    const a = await loginPatient('Asha Rao');
    const b = await loginPatient('Bela Roy');
    const put = await api().put('/me').set(auth(a)).send({ full_name: 'Asha Rao', date_of_birth: '1990-04-02', gender: 'female' });
    expect(put.status).toBe(200);
    const me = await api().get('/me').set(auth(a));
    expect(me.body.profile_complete).toBe(true);

    const dep = await api().post('/me/dependents').set(auth(a)).send({ full_name: 'Ravi Rao', relation: 'father' });
    expect(dep.status).toBe(201);
    // another patient can neither see nor change it
    expect((await api().get('/me/dependents').set(auth(b))).body.items).toHaveLength(0);
    expect((await api().put(`/me/dependents/${dep.body.id}`).set(auth(b)).send({ full_name: 'Hacked' })).status).toBe(404);
    expect((await api().delete(`/me/dependents/${dep.body.id}`).set(auth(b))).status).toBe(404);
  });

  it('rejects a future date of birth', async () => {
    const a = await loginPatient();
    const r = await api().put('/me').set(auth(a)).send({ full_name: 'Test Person', date_of_birth: '2999-01-01' });
    expect(r.status).toBe(400);
  });

  it('records privacy requests once', async () => {
    const a = await loginPatient();
    expect((await api().post('/me/data-requests').set(auth(a)).send({ type: 'export' })).status).toBe(201);
    expect((await api().post('/me/data-requests').set(auth(a)).send({ type: 'export' })).status).toBe(409);
  });
});
