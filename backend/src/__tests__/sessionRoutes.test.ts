import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { Role, SeatState, SeatType, SessionState } from '@prisma/client';

vi.mock('../socket.js', () => ({ getSocket: () => ({ emit: vi.fn(), to: () => ({ emit: vi.fn() }) }), userRoom: (id: string) => `user:${id}` }));

const { prisma } = await import('../lib/prisma.js');
const { app } = await import('../app.js');
const { signJwt } = await import('../auth.js');
const { createStoreQrToken } = await import('../entryAuth.js');

async function setup() {
  await prisma.notification.deleteMany();
  await prisma.stampAcquisition.deleteMany();
  await prisma.usageHistory.deleteMany();
  await prisma.session.deleteMany();
  await prisma.seat.deleteMany();
  await prisma.store.deleteMany();
  await prisma.wifiNetwork.deleteMany();
  await prisma.user.deleteMany();
  await prisma.stampDesign.deleteMany();

  const store = await prisma.store.create({
    data: { name: 'テスト店', layoutJson: '{}', wifiNetworks: { create: { name: 'テストWi-Fi', addresses: '127.0.0.1,::1' } } },
  });
  const seat = await prisma.seat.create({ data: { storeId: store.id, code: 'A1', type: SeatType.COUNTER, x: 0, y: 0 } });
  const users = await Promise.all(
    ['r1', 'r2'].map((n) => prisma.user.create({ data: { email: `${n}@test.local`, passwordHash: 'x', name: n } })),
  );
  const tokens = users.map((u) => signJwt({ id: u.id, role: Role.USER, email: u.email, name: u.name }));
  const body = { storeId: store.id, seatId: seat.id, peopleCount: 1, gender: 'NO_ANSWER', entryMethod: 'QR', entryToken: createStoreQrToken(store.id) };
  return { store, seat, tokens, body };
}

let ctx: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  ctx = await setup();
});

describe('entry verify (QR scan)', () => {
  const verify = (entryToken: string) =>
    request(app).post('/api/entry/verify').set('Authorization', `Bearer ${ctx.tokens[0]}`).send({ entryToken });

  it('confirms a valid QR scanned from the store Wi-Fi', async () => {
    const res = await verify(ctx.body.entryToken).expect(200);
    expect(res.body).toMatchObject({ result: 'ok', storeId: ctx.store.id, storeName: 'テスト店' });
  });

  it('says when the phone is not on the store Wi-Fi', async () => {
    await prisma.wifiNetwork.updateMany({ data: { addresses: '203.0.113.0/24' } });
    expect((await verify(ctx.body.entryToken)).body.result).toBe('not_on_store_wifi');
  });

  it('rejects forged or unknown QR codes without naming a store', async () => {
    const forged = await verify(`store:${ctx.store.id}:${'0'.repeat(64)}`);
    expect(forged.body).toEqual({ result: 'invalid' });
    expect((await verify('store:no-such-store:abc')).body).toEqual({ result: 'invalid' });
    expect((await verify('hello')).body).toEqual({ result: 'invalid' });
  });

  it('requires login', async () => {
    await request(app).post('/api/entry/verify').send({ entryToken: ctx.body.entryToken }).expect(401);
  });
});

describe('session routes', () => {
  const start = (body: object) =>
    request(app).post('/api/sessions/start').set('Authorization', `Bearer ${ctx.tokens[0]}`).send({ ...ctx.body, ...body });

  it('rejects check-in when the client is not on the store Wi-Fi', async () => {
    await prisma.wifiNetwork.updateMany({ data: { addresses: '203.0.113.0/24' } });
    const res = await start({});
    expect(res.status).toBe(403);
    expect(res.body.message).toBe('Not on store Wi-Fi');
  });

  it('rejects check-in while the store has no Wi-Fi registered', async () => {
    await prisma.store.update({ where: { id: ctx.store.id }, data: { wifiNetworks: { set: [] } } });
    const res = await start({});
    expect(res.status).toBe(403);
    expect(res.body.message).toBe('Store Wi-Fi not configured');
  });

  it('rejects check-in outside the store entry hours', async () => {
    // 現在時刻（日本時間）の1時間後から1時間だけ受付 → 今は時間外
    const nowJst = new Date(Date.now() + 9 * 60 * 60_000);
    const hh = (h: number) => String((nowJst.getUTCHours() + h) % 24).padStart(2, '0') + ':00';
    await prisma.store.update({ where: { id: ctx.store.id }, data: { entryOpenTime: hh(1), entryCloseTime: hh(2) } });
    const res = await start({});
    expect(res.status).toBe(403);
    expect(res.body.message).toBe('Outside entry hours');
    expect(res.body.openTime).toBe(hh(1));
  });

  it('rejects Wi-Fi and GPS as entry methods', async () => {
    for (const entryMethod of ['WIFI', 'GPS']) {
      const res = await start({ entryMethod, entryToken: 'anything' });
      expect(res.status).toBe(403);
      expect(res.body.message).toBe('Entry authentication failed');
    }
  });

  it('answers 201 to one and 409 to the other when two users start on the same seat at once', async () => {
    const statuses = await Promise.all(
      ctx.tokens.map((t) => request(app).post('/api/sessions/start').set('Authorization', `Bearer ${t}`).send(ctx.body)),
    ).then((rs) => rs.map((r) => r.status).sort());
    expect(statuses).toEqual([201, 409]);
  });

  it('refuses to return from away after 30 minutes and frees the seat', async () => {
    const started = await request(app).post('/api/sessions/start').set('Authorization', `Bearer ${ctx.tokens[0]}`).send(ctx.body);
    const id = started.body.id as string;
    await request(app).post(`/api/sessions/${id}/leave`).set('Authorization', `Bearer ${ctx.tokens[0]}`).expect(200);
    await prisma.session.update({ where: { id }, data: { awayStartedAt: new Date(Date.now() - 31 * 60_000) } });

    const res = await request(app).post(`/api/sessions/${id}/return`).set('Authorization', `Bearer ${ctx.tokens[0]}`);
    expect(res.status).toBe(409);
    expect(res.body.reason).toBe('away_limit');
    expect((await prisma.session.findUniqueOrThrow({ where: { id } })).state).toBe(SessionState.FORCE_ENDED);
    expect((await prisma.seat.findUniqueOrThrow({ where: { id: ctx.seat.id } })).state).toBe(SeatState.VACANT);
  });

  it('still allows returning within 30 minutes', async () => {
    const started = await request(app).post('/api/sessions/start').set('Authorization', `Bearer ${ctx.tokens[0]}`).send(ctx.body);
    const id = started.body.id as string;
    await request(app).post(`/api/sessions/${id}/leave`).set('Authorization', `Bearer ${ctx.tokens[0]}`).expect(200);
    await request(app).post(`/api/sessions/${id}/return`).set('Authorization', `Bearer ${ctx.tokens[0]}`).expect(200);
    expect((await prisma.seat.findUniqueOrThrow({ where: { id: ctx.seat.id } })).state).toBe(SeatState.IN_USE);
  });
});
