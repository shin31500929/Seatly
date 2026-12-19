import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { Role, SeatState, SeatType, SessionState } from '@prisma/client';

vi.mock('../socket.js', () => ({ getSocket: () => ({ emit: vi.fn(), to: () => ({ emit: vi.fn() }) }), userRoom: (id: string) => `user:${id}` }));

const { prisma } = await import('../lib/prisma.js');
const { app } = await import('../app.js');
const { signJwt } = await import('../auth.js');
const { createSeatQrToken } = await import('../entryAuth.js');

async function setup() {
  await prisma.notification.deleteMany();
  await prisma.stampAcquisition.deleteMany();
  await prisma.usageHistory.deleteMany();
  await prisma.session.deleteMany();
  await prisma.seat.deleteMany();
  await prisma.wifiNetwork.deleteMany();
  await prisma.user.deleteMany();
  await prisma.store.deleteMany();
  await prisma.stampDesign.deleteMany();

  const store = await prisma.store.create({
    data: { name: 'テスト店', layoutJson: '{}', wifiNetworks: { create: { name: 'テストWi-Fi', addresses: '127.0.0.1,::1' } } },
  });
  const other = await prisma.store.create({ data: { name: '別店', layoutJson: '{}' } });
  const [a1, a2] = await Promise.all(
    ['A1', 'A2'].map((code, i) => prisma.seat.create({ data: { storeId: store.id, code, type: SeatType.COUNTER, x: i * 50, y: 0 } })),
  );
  await prisma.seat.create({ data: { storeId: other.id, code: 'B1', type: SeatType.COUNTER, x: 0, y: 0 } });

  const customer = await prisma.user.create({ data: { name: '山田' } });
  const account = await prisma.user.create({ data: { loginId: 'test-store', passwordHash: 'x', name: 'テスト店', role: Role.STORE, storeId: store.id } });
  const otherAccount = await prisma.user.create({ data: { loginId: 'other-store', passwordHash: 'x', name: '別店', role: Role.STORE, storeId: other.id } });
  const customerToken = signJwt({ id: customer.id, role: Role.USER, name: customer.name, portal: 'user' });
  // 同じ店舗アカウントでも、店員画面と管理画面ではトークンが別
  const staffToken = signJwt({ id: account.id, role: Role.STORE, name: account.name, portal: 'staff' });
  const adminToken = signJwt({ id: account.id, role: Role.STORE, name: account.name, portal: 'admin' });
  const otherAdminToken = signJwt({ id: otherAccount.id, role: Role.STORE, name: otherAccount.name, portal: 'admin' });

  const started = await request(app)
    .post('/api/sessions/start')
    .set('Authorization', `Bearer ${customerToken}`)
    .send({ storeId: store.id, seatId: a1.id, peopleCount: 1, gender: 'NO_ANSWER', entryMethod: 'QR', entryToken: createSeatQrToken(a1.id) })
    .expect(201);

  return { store, other, account, a1, a2, customerToken, staffToken, adminToken, otherAdminToken, sessionId: started.body.id as string };
}

let ctx: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  ctx = await setup();
});

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('seat monitor (staff screen and admin screen)', () => {
  it('refuses customers', async () => {
    await request(app).get('/api/staff/seats').set(auth(ctx.customerToken)).expect(403);
    await request(app).post(`/api/staff/sessions/${ctx.sessionId}/force-end`).set(auth(ctx.customerToken)).expect(403);
  });

  it('lists the seats of the logged-in store with the open session on each', async () => {
    for (const token of [ctx.staffToken, ctx.adminToken]) {
      const res = await request(app).get('/api/staff/seats').set(auth(token)).expect(200);
      expect(res.body.store).toEqual({ id: ctx.store.id, name: 'テスト店', layoutJson: {} });
      expect(res.body.limits).toMatchObject({ usageMinutes: 120, awayMinutes: 30, extensionMinutes: 60, maxExtensions: 1 });
      expect(res.body.seats.map((s: { code: string }) => s.code)).toEqual(['A1', 'A2']);
      const [a1, a2] = res.body.seats;
      expect(a1.state).toBe(SeatState.IN_USE);
      expect(a1.session).toMatchObject({ id: ctx.sessionId, state: SessionState.ACTIVE, peopleCount: 1, seatCodes: ['A1'] });
      // 座席モニターには利用者名を出さない
      expect(a1.session.userName).toBeUndefined();
      expect(a1.session.user).toBeUndefined();
      expect(a2.session).toBeNull();
    }
  });

  it('force-ends a session from the staff screen, frees the seat and drops it from the list', async () => {
    await request(app).post(`/api/staff/sessions/${ctx.sessionId}/force-end`).set(auth(ctx.staffToken)).expect(200);
    const res = await request(app).get('/api/staff/seats').set(auth(ctx.staffToken)).expect(200);
    expect(res.body.seats[0]).toMatchObject({ state: SeatState.VACANT, session: null });
    const history = await prisma.usageHistory.findUniqueOrThrow({ where: { sessionId: ctx.sessionId } });
    expect(history.forced).toBe(true);
  });

  it('force-ends a session from the admin screen too', async () => {
    await request(app).post(`/api/staff/sessions/${ctx.sessionId}/force-end`).set(auth(ctx.adminToken)).expect(200);
    expect((await prisma.seat.findUniqueOrThrow({ where: { id: ctx.a1.id } })).state).toBe(SeatState.VACANT);
  });

  it('does not let another store release the seat', async () => {
    await request(app).post(`/api/staff/sessions/${ctx.sessionId}/force-end`).set(auth(ctx.otherAdminToken)).expect(404);
    const session = await prisma.session.findUniqueOrThrow({ where: { id: ctx.sessionId } });
    expect(session.state).toBe(SessionState.ACTIVE);
  });

  it('counts only the own store on the dashboard', async () => {
    const res = await request(app).get('/api/staff/dashboard').set(auth(ctx.staffToken)).expect(200);
    expect(res.body).toMatchObject({ activeUsers: 1, vacantSeats: 1, congestionRate: 50 });
  });
});

describe('staff screen and admin screen', () => {
  it('keeps a staff-screen login out of the admin APIs', async () => {
    await request(app).get('/api/admin/store').set(auth(ctx.staffToken)).expect(403);
    await request(app).get('/api/admin/store/entry-settings').set(auth(ctx.staffToken)).expect(403);
    await request(app).get('/api/admin/wifi').set(auth(ctx.staffToken)).expect(403);
    await request(app).get('/api/admin/store').set(auth(ctx.adminToken)).expect(200);
  });

  it('gives one QR per seat of the own store', async () => {
    const qr = await request(app).get('/api/admin/store/seat-qr').set(auth(ctx.adminToken)).expect(200);
    expect(qr.body.seats).toEqual([
      { id: ctx.a1.id, code: 'A1', type: 'COUNTER', capacity: null, token: createSeatQrToken(ctx.a1.id) },
      { id: ctx.a2.id, code: 'A2', type: 'COUNTER', capacity: null, token: createSeatQrToken(ctx.a2.id) },
    ]);
    expect(qr.body.wifiNetworks).toEqual([{ id: expect.any(String), name: 'テストWi-Fi' }]);
  });

  it('shows the entry settings and this device connection', async () => {
    const res = await request(app).get('/api/admin/store/entry-settings').set(auth(ctx.adminToken)).expect(200);
    expect(res.body).toMatchObject({ storeId: ctx.store.id, entryOpenTime: null, clientWifiName: 'テストWi-Fi' });
    expect(res.body.wifiNetworks).toEqual([{ id: expect.any(String), name: 'テストWi-Fi' }]);
  });

  it('saves entry hours and rejects malformed ones', async () => {
    const url = '/api/admin/store/entry-settings';
    const send = (body: object) => request(app).put(url).set(auth(ctx.adminToken)).send(body);
    const res = await send({ entryOpenTime: '07:00', entryCloseTime: '22:30' }).expect(200);
    expect(res.body).toMatchObject({ entryOpenTime: '07:00', entryCloseTime: '22:30' });
    await send({ entryOpenTime: '7:00', entryCloseTime: '22:00' }).expect(400);
    await send({ entryOpenTime: '07:00', entryCloseTime: null }).expect(400);
    expect(await prisma.store.findUniqueOrThrow({ where: { id: ctx.other.id } })).toMatchObject({ entryOpenTime: null });
  });
});

describe('staff and admin screens off the store Wi-Fi', () => {
  it('work from any network (only customers need the store Wi-Fi)', async () => {
    await prisma.wifiNetwork.updateMany({ data: { addresses: '203.0.113.0/24' } });
    await request(app).get('/api/staff/seats').set(auth(ctx.staffToken)).expect(200);
    await request(app).get('/api/admin/store/entry-settings').set(auth(ctx.adminToken)).expect(200);
    await request(app).get('/api/admin/store/seat-qr').set(auth(ctx.adminToken)).expect(200);
    await request(app).patch(`/api/admin/seats/${ctx.a2.id}`).set(auth(ctx.adminToken)).send({ x: 120 }).expect(200);
    await request(app).post(`/api/staff/sessions/${ctx.sessionId}/force-end`).set(auth(ctx.staffToken)).expect(200);
  });
});
