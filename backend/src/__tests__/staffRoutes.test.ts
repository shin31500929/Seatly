import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { Role, SeatState, SeatType, SessionState } from '@prisma/client';

vi.mock('../socket.js', () => ({ getSocket: () => ({ emit: vi.fn() }) }));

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
  await prisma.user.deleteMany();
  await prisma.stampDesign.deleteMany();

  const store = await prisma.store.create({ data: { name: 'テスト店', layoutJson: '{}' } });
  const other = await prisma.store.create({ data: { name: '別店', layoutJson: '{}' } });
  const [a1, a2] = await Promise.all(
    ['A1', 'A2'].map((code, i) => prisma.seat.create({ data: { storeId: store.id, code, type: SeatType.COUNTER, x: i * 50, y: 0 } })),
  );
  await prisma.seat.create({ data: { storeId: other.id, code: 'B1', type: SeatType.COUNTER, x: 0, y: 0 } });

  const customer = await prisma.user.create({ data: { email: 'c@test.local', passwordHash: 'x', name: '山田' } });
  const staff = await prisma.user.create({ data: { email: 's@test.local', passwordHash: 'x', name: '店員', role: Role.STAFF } });
  const customerToken = signJwt({ id: customer.id, role: Role.USER, email: customer.email, name: customer.name });
  const staffToken = signJwt({ id: staff.id, role: Role.STAFF, email: staff.email, name: staff.name });

  const started = await request(app)
    .post('/api/sessions/start')
    .set('Authorization', `Bearer ${customerToken}`)
    .send({ storeId: store.id, seatId: a1.id, peopleCount: 2, gender: 'NO_ANSWER', entryMethod: 'QR', entryToken: createStoreQrToken(store.id) })
    .expect(201);

  return { store, a1, a2, customerToken, staffToken, sessionId: started.body.id as string };
}

let ctx: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  ctx = await setup();
});

describe('staff routes', () => {
  it('refuses the staff seat list to customers', async () => {
    await request(app).get(`/api/staff/stores/${ctx.store.id}/seats`).set('Authorization', `Bearer ${ctx.customerToken}`).expect(403);
  });

  it('lists the store seats with the open session on each', async () => {
    const res = await request(app).get(`/api/staff/stores/${ctx.store.id}/seats`).set('Authorization', `Bearer ${ctx.staffToken}`).expect(200);
    expect(res.body.limits).toEqual({ usageMinutes: 120, awayMinutes: 30 });
    expect(res.body.seats.map((s: { code: string }) => s.code)).toEqual(['A1', 'A2']);
    const [a1, a2] = res.body.seats;
    expect(a1.state).toBe(SeatState.IN_USE);
    expect(a1.session).toMatchObject({ id: ctx.sessionId, state: SessionState.ACTIVE, peopleCount: 2, userName: '山田' });
    expect(a1.session.user).toBeUndefined();
    expect(a2.session).toBeNull();
  });

  it('answers 404 for an unknown store', async () => {
    await request(app).get('/api/staff/stores/nope/seats').set('Authorization', `Bearer ${ctx.staffToken}`).expect(404);
  });

  it('force-ends a session, frees the seat and drops it from the staff list', async () => {
    await request(app).post(`/api/staff/sessions/${ctx.sessionId}/force-end`).set('Authorization', `Bearer ${ctx.staffToken}`).expect(200);
    const res = await request(app).get(`/api/staff/stores/${ctx.store.id}/seats`).set('Authorization', `Bearer ${ctx.staffToken}`).expect(200);
    expect(res.body.seats[0]).toMatchObject({ state: SeatState.VACANT, session: null });
    const history = await prisma.usageHistory.findUniqueOrThrow({ where: { sessionId: ctx.sessionId } });
    expect(history.forced).toBe(true);
  });
});
