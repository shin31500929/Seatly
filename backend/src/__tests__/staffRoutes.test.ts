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
  await prisma.store.deleteMany();
  await prisma.wifiNetwork.deleteMany();
  await prisma.user.deleteMany();
  await prisma.stampDesign.deleteMany();

  const store = await prisma.store.create({
    data: { name: 'テスト店', layoutJson: '{}', wifiNetworks: { create: { name: 'テストWi-Fi', addresses: '127.0.0.1,::1' } } },
  });
  const other = await prisma.store.create({ data: { name: '別店', layoutJson: '{}' } });
  const [a1, a2] = await Promise.all(
    ['A1', 'A2'].map((code, i) => prisma.seat.create({ data: { storeId: store.id, code, type: SeatType.COUNTER, x: i * 50, y: 0 } })),
  );
  await prisma.seat.create({ data: { storeId: other.id, code: 'B1', type: SeatType.COUNTER, x: 0, y: 0 } });

  const customer = await prisma.user.create({ data: { email: 'c@test.local', passwordHash: 'x', name: '山田' } });
  const staff = await prisma.user.create({ data: { email: 's@test.local', passwordHash: 'x', name: '店員', role: Role.STAFF, storeId: store.id } });
  const customerToken = signJwt({ id: customer.id, role: Role.USER, email: customer.email, name: customer.name });
  const staffToken = signJwt({ id: staff.id, role: Role.STAFF, email: staff.email, name: staff.name });
  const admin = await prisma.user.create({ data: { email: 'a@test.local', passwordHash: 'x', name: '管理者', role: Role.ADMIN } });
  const adminToken = signJwt({ id: admin.id, role: Role.ADMIN, email: admin.email, name: admin.name });

  const started = await request(app)
    .post('/api/sessions/start')
    .set('Authorization', `Bearer ${customerToken}`)
    .send({ storeId: store.id, seatId: a1.id, peopleCount: 1, gender: 'NO_ANSWER', entryMethod: 'QR', entryToken: createSeatQrToken(a1.id) })
    .expect(201);

  return { store, other, staff, a1, a2, customerToken, staffToken, adminToken, sessionId: started.body.id as string };
}

let ctx: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  ctx = await setup();
});

describe('staff routes', () => {
  it('gives admins (not staff) one QR per seat of the store', async () => {
    await request(app).get(`/api/admin/stores/${ctx.store.id}/seat-qr`).set('Authorization', `Bearer ${ctx.staffToken}`).expect(403);
    const qr = await request(app).get(`/api/admin/stores/${ctx.store.id}/seat-qr`).set('Authorization', `Bearer ${ctx.adminToken}`).expect(200);
    expect(qr.body.seats).toEqual([
      { id: ctx.a1.id, code: 'A1', type: 'COUNTER', token: createSeatQrToken(ctx.a1.id) },
      { id: ctx.a2.id, code: 'A2', type: 'COUNTER', token: createSeatQrToken(ctx.a2.id) },
    ]);
    expect(qr.body.wifiNetworks).toEqual([{ id: expect.any(String), name: 'テストWi-Fi' }]);
  });

  it('shows admins (not staff) the store entry settings and their own connection', async () => {
    const url = `/api/admin/stores/${ctx.store.id}/entry-settings`;
    await request(app).get(url).set('Authorization', `Bearer ${ctx.staffToken}`).expect(403);
    const res = await request(app).get(url).set('Authorization', `Bearer ${ctx.adminToken}`).expect(200);
    expect(res.body.seats).toBeUndefined();
    expect(res.body.wifiNetworks).toEqual([{ id: expect.any(String), name: 'テストWi-Fi' }]);
    expect(res.body.entryOpenTime).toBeNull();
    expect(res.body.clientWifiName).toBe('テストWi-Fi');
  });

  it('lets only admins pick the store Wi-Fi and entry hours', async () => {
    const other = await prisma.wifiNetwork.create({ data: { name: 'Seatly_Guest', addresses: '203.0.113.5,2001:db8:1::/48' } });
    const url = `/api/admin/stores/${ctx.store.id}/entry-settings`;
    const body = { entryOpenTime: '07:00', entryCloseTime: '22:30', wifiIds: [other.id] };
    await request(app).put(url).set('Authorization', `Bearer ${ctx.staffToken}`).send(body).expect(403);
    const res = await request(app).put(url).set('Authorization', `Bearer ${ctx.adminToken}`).send(body).expect(200);
    expect(res.body.wifiNetworks).toEqual([{ id: other.id, name: 'Seatly_Guest' }]);
    expect(res.body.clientWifiName).toBeNull();
    const saved = await prisma.store.findUniqueOrThrow({ where: { id: ctx.store.id }, include: { wifiNetworks: true } });
    expect(saved).toMatchObject({ entryOpenTime: '07:00', entryCloseTime: '22:30' });
    expect(saved.wifiNetworks.map((w) => w.name)).toEqual(['Seatly_Guest']);
  });

  it('rejects malformed entry settings', async () => {
    const url = `/api/admin/stores/${ctx.store.id}/entry-settings`;
    const send = (body: object) => request(app).put(url).set('Authorization', `Bearer ${ctx.adminToken}`).send(body);
    await send({ entryOpenTime: '7:00', entryCloseTime: '22:00', wifiIds: [] }).expect(400);
    await send({ entryOpenTime: '07:00', entryCloseTime: null, wifiIds: [] }).expect(400);
    const unknown = await send({ entryOpenTime: null, entryCloseTime: null, wifiIds: ['no-such-wifi'] }).expect(400);
    expect(unknown.body.message).toBe('Unknown Wi-Fi');
  });

  it('refuses the staff seat list to customers', async () => {
    await request(app).get('/api/staff/seats').set('Authorization', `Bearer ${ctx.customerToken}`).expect(403);
  });

  it('lists the store seats with the open session on each', async () => {
    const res = await request(app).get('/api/staff/seats').set('Authorization', `Bearer ${ctx.staffToken}`).expect(200);
    expect(res.body.limits).toMatchObject({ usageMinutes: 120, awayMinutes: 30, extensionMinutes: 60, maxExtensions: 1 });
    expect(res.body.seats.map((s: { code: string }) => s.code)).toEqual(['A1', 'A2']);
    const [a1, a2] = res.body.seats;
    expect(a1.state).toBe(SeatState.IN_USE);
    expect(a1.session).toMatchObject({ id: ctx.sessionId, state: SessionState.ACTIVE, peopleCount: 1, userName: '山田', seatCodes: ['A1'] });
    expect(a1.session.user).toBeUndefined();
    expect(a2.session).toBeNull();
  });

  it('shows staff only their own store, with no store to pick', async () => {
    const res = await request(app).get('/api/staff/seats').set('Authorization', `Bearer ${ctx.staffToken}`).expect(200);
    expect(res.body.store).toEqual({ id: ctx.store.id, name: 'テスト店', layoutJson: {} });
    await request(app).get(`/api/staff/stores/${ctx.other.id}/seats`).set('Authorization', `Bearer ${ctx.staffToken}`).expect(404);
  });

  it('tells staff with no store assigned to ask an admin', async () => {
    await prisma.user.update({ where: { id: ctx.staff.id }, data: { storeId: null } });
    const res = await request(app).get('/api/staff/seats').set('Authorization', `Bearer ${ctx.staffToken}`).expect(409);
    expect(res.body.message).toBe('No store assigned');
    await request(app).post(`/api/staff/sessions/${ctx.sessionId}/force-end`).set('Authorization', `Bearer ${ctx.staffToken}`).expect(409);
  });

  it('does not let staff release a seat in another store', async () => {
    await prisma.user.update({ where: { id: ctx.staff.id }, data: { storeId: ctx.other.id } });
    await request(app).post(`/api/staff/sessions/${ctx.sessionId}/force-end`).set('Authorization', `Bearer ${ctx.staffToken}`).expect(404);
    const session = await prisma.session.findUniqueOrThrow({ where: { id: ctx.sessionId } });
    expect(session.state).toBe(SessionState.ACTIVE);
  });

  it('counts only their own store on the dashboard', async () => {
    const res = await request(app).get('/api/staff/dashboard').set('Authorization', `Bearer ${ctx.staffToken}`).expect(200);
    expect(res.body).toMatchObject({ activeUsers: 1, vacantSeats: 1, congestionRate: 50 });
  });

  it('force-ends a session, frees the seat and drops it from the staff list', async () => {
    await request(app).post(`/api/staff/sessions/${ctx.sessionId}/force-end`).set('Authorization', `Bearer ${ctx.staffToken}`).expect(200);
    const res = await request(app).get('/api/staff/seats').set('Authorization', `Bearer ${ctx.staffToken}`).expect(200);
    expect(res.body.seats[0]).toMatchObject({ state: SeatState.VACANT, session: null });
    const history = await prisma.usageHistory.findUniqueOrThrow({ where: { sessionId: ctx.sessionId } });
    expect(history.forced).toBe(true);
  });
});

describe('staff and admin are fully separate', () => {
  it('keeps admins out of the staff APIs and staff out of the admin APIs', async () => {
    const staff = { Authorization: `Bearer ${ctx.staffToken}` };
    const admin = { Authorization: `Bearer ${ctx.adminToken}` };
    await request(app).get('/api/staff/seats').set(admin).expect(403);
    await request(app).get('/api/staff/dashboard').set(admin).expect(403);
    await request(app).post(`/api/staff/sessions/${ctx.sessionId}/force-end`).set(admin).expect(403);
    await request(app).get(`/api/staff/stores/${ctx.store.id}/entry-qr`).set(staff).expect(404);
    await request(app).get(`/api/admin/stores/${ctx.store.id}/entry-settings`).set(staff).expect(403);
    await request(app).get('/api/admin/wifi').set(staff).expect(403);
  });
});

describe('staff and admin screens off the store Wi-Fi', () => {
  it('work from any network (only customers need the store Wi-Fi)', async () => {
    await prisma.wifiNetwork.updateMany({ data: { addresses: '203.0.113.0/24' } });
    const staff = { Authorization: `Bearer ${ctx.staffToken}` };
    const admin = { Authorization: `Bearer ${ctx.adminToken}` };
    await request(app).get('/api/staff/seats').set(staff).expect(200);
    await request(app).get(`/api/admin/stores/${ctx.store.id}/entry-settings`).set(admin).expect(200);
    await request(app).get(`/api/admin/stores/${ctx.store.id}/seat-qr`).set(admin).expect(200);
    await request(app).patch(`/api/admin/seats/${ctx.a2.id}`).set(admin).send({ x: 120 }).expect(200);
    await request(app).post(`/api/staff/sessions/${ctx.sessionId}/force-end`).set(staff).expect(200);
  });
});
