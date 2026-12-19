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
  const seat = await prisma.seat.create({ data: { storeId: store.id, code: 'A1', type: SeatType.COUNTER, x: 0, y: 0 } });
  const users = await Promise.all(
    ['r1', 'r2'].map((n) => prisma.user.create({ data: { name: n } })),
  );
  const tokens = users.map((u) => signJwt({ id: u.id, role: Role.USER, name: u.name, portal: 'user' }));
  const body = { storeId: store.id, seatId: seat.id, peopleCount: 1, gender: 'NO_ANSWER', entryMethod: 'QR', entryToken: createSeatQrToken(seat.id) };
  return { store, seat, tokens, body };
}

let ctx: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  ctx = await setup();
});

describe('extending the usage time', () => {
  async function startedMinutesAgo(minutes: number) {
    const res = await request(app).post('/api/sessions/start').set('Authorization', `Bearer ${ctx.tokens[0]}`).send(ctx.body).expect(201);
    await prisma.session.update({
      where: { id: res.body.id },
      data: { startedAt: new Date(Date.now() - minutes * 60_000), notifiedUsage10: true },
    });
    return res.body.id as string;
  }
  const extend = (id: string) => request(app).post(`/api/sessions/${id}/extend`).set('Authorization', `Bearer ${ctx.tokens[0]}`);

  it('extends by 1 hour once, in the last 10 minutes, from the store Wi-Fi', async () => {
    const id = await startedMinutesAgo(115);
    const res = await extend(id).expect(200);
    expect(res.body).toMatchObject({ extensionCount: 1, extendedMinutes: 60, notifiedUsage10: false });
    const again = await extend(id);
    expect(again.status).toBe(409);
    expect(again.body.message).toBe('No more extensions');
  });

  it('keeps an extended session open past 2 hours', async () => {
    const id = await startedMinutesAgo(115);
    await extend(id).expect(200);
    await prisma.session.update({ where: { id }, data: { startedAt: new Date(Date.now() - 130 * 60_000) } });
    const { releaseExpiredSessions } = await import('../sessionService.js');
    expect(await releaseExpiredSessions()).toEqual([]);
    await prisma.session.update({ where: { id }, data: { startedAt: new Date(Date.now() - 181 * 60_000) } });
    expect((await releaseExpiredSessions()).map((r) => r.reason)).toEqual(['usage_limit']);
  });

  it('refuses to extend too early', async () => {
    const id = await startedMinutesAgo(60);
    const res = await extend(id);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe('Too early to extend');
  });

  it('refuses to extend away from the store Wi-Fi', async () => {
    const id = await startedMinutesAgo(115);
    await prisma.wifiNetwork.updateMany({ data: { addresses: '203.0.113.0/24' } });
    const res = await extend(id);
    expect(res.status).toBe(403);
    expect(res.body.message).toBe('Not on store Wi-Fi');
  });

  it('refuses to extend while away from the seat', async () => {
    const id = await startedMinutesAgo(115);
    await request(app).post(`/api/sessions/${id}/leave`).set('Authorization', `Bearer ${ctx.tokens[0]}`).expect(200);
    const res = await extend(id);
    expect(res.status).toBe(409);
    expect(res.body.message).toBe('Return to your seat to extend');
  });

  it("refuses someone else's session", async () => {
    const id = await startedMinutesAgo(115);
    await request(app).post(`/api/sessions/${id}/extend`).set('Authorization', `Bearer ${ctx.tokens[1]}`).expect(404);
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
    await prisma.store.update({ where: { id: ctx.store.id }, data: { wifiNetworks: { deleteMany: {} } } });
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

describe('seat QR codes', () => {
  it("tells the app which seat a scanned QR belongs to", async () => {
    const res = await request(app)
      .post('/api/entry/seat')
      .set('Authorization', `Bearer ${ctx.tokens[0]}`)
      .send({ entryToken: createSeatQrToken(ctx.seat.id) })
      .expect(200);
    expect(res.body).toMatchObject({ storeId: ctx.store.id, storeName: 'テスト店', seat: { id: ctx.seat.id, code: 'A1', state: 'VACANT' } });

    await request(app).post('/api/entry/seat').set('Authorization', `Bearer ${ctx.tokens[0]}`).send({ entryToken: 'seat:' + ctx.seat.id }).expect(404);
    await request(app).post('/api/entry/seat').set('Authorization', `Bearer ${ctx.tokens[0]}`).send({ entryToken: createSeatQrToken('gone') }).expect(404);
    await request(app).post('/api/entry/seat').send({ entryToken: createSeatQrToken(ctx.seat.id) }).expect(401);
  });

  it("only starts on the seat whose QR was scanned", async () => {
    const other = await prisma.seat.create({ data: { storeId: ctx.store.id, code: 'A2', type: SeatType.COUNTER, x: 50, y: 0 } });
    const res = await request(app)
      .post('/api/sessions/start')
      .set('Authorization', `Bearer ${ctx.tokens[0]}`)
      .send({ ...ctx.body, seatId: other.id })
      .expect(403);
    expect(res.body.message).toBe('Entry authentication failed');
    await request(app).post('/api/sessions/start').set('Authorization', `Bearer ${ctx.tokens[0]}`).send(ctx.body).expect(201);
  });
});

describe('group seating by party size', () => {
  async function seats() {
    const mk = (code: string, type: SeatType, x: number) => prisma.seat.create({ data: { storeId: ctx.store.id, code, type, x, y: 0 } });
    return { t1: await mk('T1', SeatType.TABLE, 50), t2: await mk('T2', SeatType.TABLE, 100), r1: await mk('R1', SeatType.TERRACE, 150), a2: await mk('A2', SeatType.COUNTER, 200) };
  }
  const start = (body: object) => request(app).post('/api/sessions/start').set('Authorization', `Bearer ${ctx.tokens[0]}`).send(body);

  it('lets a party hold seats up to the first even number at or above its size', async () => {
    const s = await seats();
    // 3名: 定員3〜4まで。テーブル2つ（4名分）を確保できる
    const res = await start({ ...ctx.body, seatId: s.t1.id, entryToken: createSeatQrToken(s.t1.id), peopleCount: 3, extraSeatIds: [s.t2.id] }).expect(201);
    expect(res.body.heldSeats.map((x: { code: string }) => x.code).sort()).toEqual(['T1', 'T2']);
    const held = await prisma.seat.findMany({ where: { id: { in: [s.t1.id, s.t2.id] } } });
    expect(held.every((x) => x.state === SeatState.IN_USE && x.heldById === res.body.id)).toBe(true);

    // 離席・復帰・終了はグループの全席に反映される
    await request(app).post(`/api/sessions/${res.body.id}/leave`).set('Authorization', `Bearer ${ctx.tokens[0]}`).expect(200);
    expect((await prisma.seat.findUnique({ where: { id: s.t2.id } }))!.state).toBe(SeatState.AWAY);
    await request(app).post(`/api/sessions/${res.body.id}/return`).set('Authorization', `Bearer ${ctx.tokens[0]}`).expect(200);
    expect((await prisma.seat.findUnique({ where: { id: s.t2.id } }))!.state).toBe(SeatState.IN_USE);
    await request(app).post(`/api/sessions/${res.body.id}/end`).set('Authorization', `Bearer ${ctx.tokens[0]}`).expect(200);
    const after = await prisma.seat.findMany({ where: { id: { in: [s.t1.id, s.t2.id] } } });
    expect(after.every((x) => x.state === SeatState.VACANT && x.heldById === null)).toBe(true);
    const history = await prisma.usageHistory.findFirst({ where: { sessionId: res.body.id } });
    expect(history!.seatCode).toBe('T1, T2');
  });

  it('refuses too many or too few seats for the party', async () => {
    const s = await seats();
    const t1 = { ...ctx.body, seatId: s.t1.id, entryToken: createSeatQrToken(s.t1.id) };
    // 2名でテーブル2つ（4名分）は多すぎる
    const tooMany = await start({ ...t1, peopleCount: 2, extraSeatIds: [s.t2.id] }).expect(400);
    expect(tooMany.body.message).toBe('Seats do not fit the party size');
    // 3名でテーブル1つ（2名分）は足りない
    await start({ ...t1, peopleCount: 3 }).expect(400);
    // 2名でカウンター1席は足りない
    await start({ ...ctx.body, peopleCount: 2 }).expect(400);
    // 3名でテーブル+カウンター（3名分）はOK、1名でテーブル（2名分）もOK
    await start({ ...t1, peopleCount: 3, extraSeatIds: [s.a2.id] }).expect(201);
    await request(app)
      .post('/api/sessions/start')
      .set('Authorization', `Bearer ${ctx.tokens[1]}`)
      .send({ ...ctx.body, seatId: s.r1.id, entryToken: createSeatQrToken(s.r1.id) })
      .expect(201);
  });

  it('uses the number of people set for a terrace seat', async () => {
    const terrace = await prisma.seat.create({ data: { storeId: ctx.store.id, code: 'R6', type: SeatType.TERRACE, capacity: 6, x: 0, y: 100 } });
    const table = await prisma.seat.create({ data: { storeId: ctx.store.id, code: 'T9', type: SeatType.TABLE, x: 50, y: 100 } });
    const body = { ...ctx.body, seatId: terrace.id, entryToken: createSeatQrToken(terrace.id) };
    // 6名用テラス1席なら4名でも6名でも使える
    const four = await start({ ...body, peopleCount: 4 }).expect(201);
    await request(app).post(`/api/sessions/${four.body.id}/end`).set('Authorization', `Bearer ${ctx.tokens[0]}`).expect(200);
    // 6名用テラス+テーブル（8名分）は4名には多すぎ、8名ならOK
    await start({ ...body, peopleCount: 4, extraSeatIds: [table.id] }).expect(400);
    await start({ ...body, peopleCount: 8, extraSeatIds: [table.id] }).expect(201);
  });

  it('claims all seats or none', async () => {
    const s = await seats();
    await prisma.seat.update({ where: { id: s.t2.id }, data: { state: SeatState.IN_USE } });
    await start({ ...ctx.body, seatId: s.t1.id, entryToken: createSeatQrToken(s.t1.id), peopleCount: 4, extraSeatIds: [s.t2.id] }).expect(409);
    expect((await prisma.seat.findUnique({ where: { id: s.t1.id } }))!.state).toBe(SeatState.VACANT);
  });
});

describe('guest mode', () => {
  it('lets a guest use a seat without registering, without awarding a stamp', async () => {
    await prisma.stampDesign.create({ data: { title: 'コーヒー', imageEmoji: '☕', rarity: 'COMMON', weight: 1 } });
    const login = await request(app).post('/api/auth/guest').expect(201);
    expect(login.body).toMatchObject({ role: 'USER', name: 'ゲスト', guest: true });
    const auth = `Bearer ${login.body.token}`;

    const started = await request(app).post('/api/sessions/start').set('Authorization', auth).send(ctx.body).expect(201);
    const ended = await request(app).post(`/api/sessions/${started.body.id}/end`).set('Authorization', auth).expect(200);
    expect(ended.body.stamp).toBeNull();
    expect(await prisma.stampAcquisition.count()).toBe(0);
    const history = await request(app).get('/api/history/me').set('Authorization', auth).expect(200);
    expect(history.body).toHaveLength(1);
  });

  it('gives every guest a separate account', async () => {
    const a = await request(app).post('/api/auth/guest').expect(201);
    const b = await request(app).post('/api/auth/guest').expect(201);
    expect(a.body.token).not.toBe(b.body.token);
    expect(await prisma.user.count({ where: { isGuest: true } })).toBe(2);
  });

  it('still awards stamps to registered customers', async () => {
    await prisma.stampDesign.create({ data: { title: 'コーヒー', imageEmoji: '☕', rarity: 'COMMON', weight: 1 } });
    const auth = `Bearer ${ctx.tokens[0]}`;
    const started = await request(app).post('/api/sessions/start').set('Authorization', auth).send(ctx.body).expect(201);
    const ended = await request(app).post(`/api/sessions/${started.body.id}/end`).set('Authorization', auth).expect(200);
    expect(ended.body.stamp).toMatchObject({ title: 'コーヒー' });
  });
});
