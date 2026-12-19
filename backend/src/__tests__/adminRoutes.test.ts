import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { Role, SeatType } from '@prisma/client';
import bcrypt from 'bcryptjs';

const emit = vi.fn();
vi.mock('../socket.js', () => ({ getSocket: () => ({ emit, to: () => ({ emit }) }), userRoom: (id: string) => `user:${id}` }));

const { prisma } = await import('../lib/prisma.js');
const { app } = await import('../app.js');
const { signJwt } = await import('../auth.js');
const { createSeatQrToken } = await import('../entryAuth.js');

async function reset() {
  await prisma.notification.deleteMany();
  await prisma.stampAcquisition.deleteMany();
  await prisma.usageHistory.deleteMany();
  await prisma.session.deleteMany();
  await prisma.seat.deleteMany();
  await prisma.wifiNetwork.deleteMany();
  await prisma.user.deleteMany();
  await prisma.store.deleteMany();
  await prisma.stampDesign.deleteMany();
}

async function setup() {
  await reset();
  emit.mockClear();
  const store = await prisma.store.create({
    data: { name: 'テスト店', layoutJson: '{}', wifiNetworks: { create: { name: 'テストWi-Fi', addresses: '127.0.0.1,::1' } } },
  });
  const seat = await prisma.seat.create({ data: { storeId: store.id, code: 'A1', type: SeatType.COUNTER, x: 0, y: 0 } });
  const passwordHash = await bcrypt.hash('store-pass', 4);
  const account = await prisma.user.create({ data: { loginId: 'test-store', passwordHash, name: 'テスト店', role: Role.STORE, storeId: store.id } });
  const customer = await prisma.user.create({ data: { name: '山田' } });
  return {
    store,
    seat,
    account,
    customer: { user: customer, token: signJwt({ id: customer.id, role: Role.USER, name: customer.name, portal: 'user' }) },
    admin: { token: signJwt({ id: account.id, role: Role.STORE, name: account.name, portal: 'admin' }) },
    staff: { token: signJwt({ id: account.id, role: Role.STORE, name: account.name, portal: 'staff' }) },
  };
}

let ctx: Awaited<ReturnType<typeof setup>>;
beforeEach(async () => {
  ctx = await setup();
});

const as = (token: string) => ({ Authorization: `Bearer ${token}` });

describe('customer sign-up and login (full name + birth date)', () => {
  const register = (body: object) => request(app).post('/api/auth/register').send(body);
  const login = (body: object) => request(app).post('/api/auth/customer-login').send(body);
  const hanako = { name: '山田 花子', birthDate: '1990-04-01' };

  it('creates a USER account, returns a token and lets them log in', async () => {
    const res = await register({ ...hanako, name: ' 山田　花子 ' }).expect(201);
    expect(res.body).toMatchObject({ role: 'USER', name: '山田 花子' });
    const saved = await prisma.user.findFirstOrThrow({ where: { nameKey: '山田花子' } });
    expect(saved).toMatchObject({ loginId: null, passwordHash: null, birthDate: '1990-04-01', role: 'USER' });
    // 空白や全角/半角の違いは同じ名前として扱う
    const again = await login({ ...hanako, name: '山田花子' }).expect(200);
    await request(app).get('/api/sessions/current').set(as(again.body.token)).expect(200);
  });

  it('never lets sign-up choose a role', async () => {
    const res = await register({ ...hanako, role: 'ADMIN' }).expect(201);
    expect(res.body.role).toBe('USER');
  });

  it('rejects the same name and birth date twice, and bad input', async () => {
    await register(hanako).expect(201);
    expect((await register({ ...hanako, name: '山田花子' }).expect(409)).body.message).toBe('Already registered');
    await register({ ...hanako, birthDate: '1990-01-01' }).expect(201); // 同姓同名でも誕生日が違えば別の人
    await register({ ...hanako, name: '  ' }).expect(400);
    await register({ ...hanako, name: '別人', birthDate: '1990-02-30' }).expect(400);
    await register({ ...hanako, name: '別人', birthDate: '2999-01-01' }).expect(400);
  });

  it('rejects an unknown name or birth date', async () => {
    await register(hanako).expect(201);
    await login({ ...hanako, birthDate: '1990-04-02' }).expect(401);
    await login({ ...hanako, name: '山田 太郎' }).expect(401);
    await login({ name: '', birthDate: 'x' }).expect(401);
  });

  it('does not let a store account log in through the customer page', async () => {
    await prisma.user.update({ where: { id: ctx.account.id }, data: { nameKey: 'テスト店', birthDate: '1990-01-01' } });
    await login({ name: 'テスト店', birthDate: '1990-01-01' }).expect(401);
  });

  it('does not let customers into the staff or admin screens', async () => {
    await request(app).get('/api/staff/seats').set(as(ctx.customer.token)).expect(403);
    await request(app).get('/api/admin/store').set(as(ctx.customer.token)).expect(403);
    await request(app).get('/api/admin/store').expect(401);
  });
});

describe('store accounts', () => {
  const signup = (body: object) => request(app).post('/api/auth/store-signup').send(body);
  const login = (loginId: string, password: string, portal: string) => request(app).post('/api/auth/login').send({ loginId, password, portal });

  it('creates a store and its one account together, logged in to the admin screen', async () => {
    const res = await signup({ storeName: '新宿店', loginId: 'Shinjuku', password: 'shinjuku-pass' }).expect(201);
    expect(res.body).toMatchObject({ role: 'STORE', name: '新宿店', portal: 'admin' });
    const store = await request(app).get('/api/admin/store').set(as(res.body.token)).expect(200);
    expect(store.body).toMatchObject({ name: '新宿店', loginId: 'shinjuku' });
    // 新しい店舗は席もWi-Fiもない（Wi-Fiを登録するまでチェックイン不可）
    expect(await prisma.seat.count({ where: { storeId: store.body.id } })).toBe(0);
    expect(await prisma.wifiNetwork.count({ where: { storeId: store.body.id } })).toBe(0);
    // お客さまの店舗一覧にも出る
    const list = await request(app).get('/api/stores').set(as(ctx.customer.token)).expect(200);
    expect(list.body.map((s: { name: string }) => s.name)).toContain('新宿店');
  });

  it('refuses a used ID and bad input', async () => {
    expect((await signup({ storeName: '別店', loginId: 'test-store', password: 'long-password' }).expect(409)).body.message).toBe('ID already used');
    await signup({ storeName: '', loginId: 'abc', password: 'long-password' }).expect(400);
    await signup({ storeName: '店', loginId: 'a b', password: 'long-password' }).expect(400);
    await signup({ storeName: '店', loginId: 'ab', password: 'long-password' }).expect(400);
    await signup({ storeName: '店', loginId: 'abc', password: 'short' }).expect(400);
    expect(await prisma.store.count()).toBe(1);
  });

  it('logs the same account in to both the staff and the admin screen', async () => {
    const staff = await login('test-store', 'store-pass', 'staff').expect(200);
    expect(staff.body).toMatchObject({ role: 'STORE', name: 'テスト店', portal: 'staff' });
    const admin = await login('TEST-STORE', 'store-pass', 'admin').expect(200);
    expect(admin.body.portal).toBe('admin');
    await request(app).get('/api/staff/seats').set(as(staff.body.token)).expect(200);
    await request(app).get('/api/admin/store').set(as(staff.body.token)).expect(403);
    await request(app).get('/api/admin/store').set(as(admin.body.token)).expect(200);
  });

  it('refuses a wrong password, unknown IDs and customers', async () => {
    const res = await login('test-store', 'wrong-pass', 'admin').expect(401);
    expect(res.body.token).toBeUndefined();
    await login('nobody', 'store-pass', 'staff').expect(401);
    await request(app).post('/api/auth/login').send({ loginId: 'test-store', password: 'store-pass', portal: 'user' }).expect(400);
  });

  it('renames the store (and the account) and changes the password', async () => {
    await request(app).patch('/api/admin/store').set(as(ctx.admin.token)).send({ name: '渋谷南口店' }).expect(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: ctx.account.id } })).name).toBe('渋谷南口店');
    expect(emit).toHaveBeenCalledWith('store:layout-changed', { storeId: ctx.store.id });

    const url = '/api/admin/account/password';
    await request(app).put(url).set(as(ctx.admin.token)).send({ currentPassword: 'nope', newPassword: 'new-store-pass' }).expect(400);
    await request(app).put(url).set(as(ctx.admin.token)).send({ currentPassword: 'store-pass', newPassword: 'short' }).expect(400);
    await request(app).put(url).set(as(ctx.admin.token)).send({ currentPassword: 'store-pass', newPassword: 'new-store-pass' }).expect(204);
    await login('test-store', 'new-store-pass', 'staff').expect(200);
    await login('test-store', 'store-pass', 'staff').expect(401);
  });

  it('deletes its own store with the seats, Wi-Fi and account, but keeps usage history', async () => {
    const started = await request(app)
      .post('/api/sessions/start')
      .set(as(ctx.customer.token))
      .send({ storeId: ctx.store.id, seatId: ctx.seat.id, peopleCount: 1, gender: 'NO_ANSWER', entryMethod: 'QR', entryToken: createSeatQrToken(ctx.seat.id) })
      .expect(201);
    // 利用中の席があるあいだは削除できない
    expect((await request(app).delete('/api/admin/store').set(as(ctx.admin.token)).expect(409)).body.message).toBe('Store has seats in use');
    await request(app).delete('/api/admin/store').set(as(ctx.staff.token)).expect(403);

    await request(app).post(`/api/sessions/${started.body.id}/end`).set(as(ctx.customer.token)).expect(200);
    const other = await prisma.store.create({ data: { name: '別店', layoutJson: '{}' } });
    await request(app).delete('/api/admin/store').set(as(ctx.admin.token)).expect(204);

    expect(await prisma.store.findMany({ select: { id: true } })).toEqual([{ id: other.id }]);
    expect(await prisma.seat.count({ where: { storeId: ctx.store.id } })).toBe(0);
    expect(await prisma.wifiNetwork.count()).toBe(0);
    expect(await prisma.user.findUnique({ where: { id: ctx.account.id } })).toBeNull();
    expect(emit).toHaveBeenCalledWith('store:layout-changed', { storeId: ctx.store.id });
    await request(app).get('/api/admin/store').set(as(ctx.admin.token)).expect(403);
    await request(app).post('/api/auth/login').send({ loginId: 'test-store', password: 'store-pass', portal: 'admin' }).expect(401);
    const history = await request(app).get('/api/history/me').set(as(ctx.customer.token)).expect(200);
    expect(history.body).toHaveLength(1);
    expect(history.body[0]).toMatchObject({ seatCode: 'A1', storeName: 'テスト店', sessionId: null });
  });

  it('refuses to delete the store while a seat is away', async () => {
    await prisma.seat.update({ where: { id: ctx.seat.id }, data: { state: 'AWAY' } });
    await request(app).delete('/api/admin/store').set(as(ctx.admin.token)).expect(409);
  });
});

describe('admin: seats of the own store', () => {
  it('adds, edits and deletes seats and tells clients to reload the map', async () => {
    const created = await request(app).post('/api/admin/seats').set(as(ctx.admin.token)).send({ code: 'S-01', type: 'TABLE', x: 120, y: 60 }).expect(201);
    expect(created.body).toMatchObject({ code: 'S-01', state: 'VACANT', storeId: ctx.store.id });
    expect(emit).toHaveBeenCalledWith('store:layout-changed', { storeId: ctx.store.id });

    await request(app).patch(`/api/admin/seats/${created.body.id}`).set(as(ctx.admin.token)).send({ x: 200 }).expect(200);
    await request(app).patch(`/api/admin/seats/${created.body.id}`).set(as(ctx.admin.token)).send({ code: 'A1' }).expect(409);
    await request(app).post('/api/admin/seats').set(as(ctx.admin.token)).send({ code: 'A1', type: 'COUNTER', x: 0, y: 0 }).expect(409);
    await request(app).post('/api/admin/seats').set(as(ctx.admin.token)).send({ code: 'bad code!', type: 'COUNTER', x: 0, y: 0 }).expect(400);

    const list = await request(app).get('/api/admin/seats').set(as(ctx.admin.token)).expect(200);
    expect(list.body.map((s: { code: string }) => s.code)).toEqual(['A1', 'S-01']);

    await request(app).delete(`/api/admin/seats/${created.body.id}`).set(as(ctx.admin.token)).expect(204);
    expect(await prisma.seat.count({ where: { storeId: ctx.store.id } })).toBe(1);
  });

  it('lets the store set the number of people for a terrace seat only', async () => {
    const add = (body: object) => request(app).post('/api/admin/seats').set(as(ctx.admin.token)).send(body);
    const terrace = await add({ code: 'T-01', type: 'TERRACE', capacity: 6, x: 0, y: 100 }).expect(201);
    expect(terrace.body.capacity).toBe(6);
    // 人数を省くとテラスは2名
    expect((await add({ code: 'T-02', type: 'TERRACE', x: 60, y: 100 }).expect(201)).body.capacity).toBe(2);
    // テラス以外では人数を持たない
    expect((await add({ code: 'S-01', type: 'TABLE', capacity: 6, x: 120, y: 100 }).expect(201)).body.capacity).toBeNull();
    await add({ code: 'T-03', type: 'TERRACE', capacity: 0, x: 0, y: 200 }).expect(400);
    await add({ code: 'T-03', type: 'TERRACE', capacity: 9, x: 0, y: 200 }).expect(400);

    const patch = (body: object) => request(app).patch(`/api/admin/seats/${terrace.body.id}`).set(as(ctx.admin.token)).send(body);
    // 位置だけ変えても人数はそのまま
    expect((await patch({ x: 10 }).expect(200)).body.capacity).toBe(6);
    expect((await patch({ capacity: 3 }).expect(200)).body.capacity).toBe(3);
    // テーブルに変えると人数は消える
    expect((await patch({ type: 'TABLE' }).expect(200)).body.capacity).toBeNull();
  });

  it('cannot touch the seats of another store', async () => {
    const other = await prisma.store.create({ data: { name: '別店', layoutJson: '{}' } });
    const foreign = await prisma.seat.create({ data: { storeId: other.id, code: 'Z1', type: SeatType.COUNTER, x: 0, y: 0 } });
    await request(app).patch(`/api/admin/seats/${foreign.id}`).set(as(ctx.admin.token)).send({ x: 99 }).expect(404);
    await request(app).delete(`/api/admin/seats/${foreign.id}`).set(as(ctx.admin.token)).expect(404);
    expect(await prisma.seat.findUnique({ where: { id: foreign.id } })).toMatchObject({ x: 0 });
  });

  it('saves the floor plan: floor size and every seat position at once, even for occupied seats', async () => {
    await prisma.store.update({ where: { id: ctx.store.id }, data: { layoutJson: JSON.stringify({ width: 360, height: 640, bg: '/x.svg' }) } });
    const b = await prisma.seat.create({ data: { storeId: ctx.store.id, code: 'B1', type: SeatType.TABLE, x: 60, y: 0, state: 'IN_USE' } });
    const url = '/api/admin/store/layout';
    const body = { width: 400, height: 300, seats: [{ id: ctx.seat.id, x: 16, y: 200 }, { id: b.id, x: 320, y: 24 }] };

    await request(app).put(url).set(as(ctx.staff.token)).send(body).expect(403);
    emit.mockClear();
    await request(app).put(url).set(as(ctx.admin.token)).send(body).expect(200);
    expect(emit).toHaveBeenCalledWith('store:layout-changed', { storeId: ctx.store.id });

    expect(await prisma.seat.findUnique({ where: { id: b.id } })).toMatchObject({ x: 320, y: 24, state: 'IN_USE' });
    const stores = await request(app).get('/api/stores').set(as(ctx.customer.token)).expect(200);
    expect(stores.body[0].layoutJson).toEqual({ width: 400, height: 300, bg: '/x.svg' });

    // seats of another store, seats outside the floor and silly sizes are refused
    const other = await prisma.store.create({ data: { name: '別店', layoutJson: '{}' } });
    const foreign = await prisma.seat.create({ data: { storeId: other.id, code: 'Z1', type: SeatType.COUNTER, x: 0, y: 0 } });
    await request(app).put(url).set(as(ctx.admin.token)).send({ ...body, seats: [{ id: foreign.id, x: 0, y: 0 }] }).expect(400);
    await request(app).put(url).set(as(ctx.admin.token)).send({ ...body, seats: [{ id: b.id, x: 500, y: 0 }] }).expect(400);
    await request(app).put(url).set(as(ctx.admin.token)).send({ ...body, width: 50 }).expect(400);
    expect(await prisma.seat.findUnique({ where: { id: foreign.id } })).toMatchObject({ x: 0, y: 0 });
  });

  it('refuses to delete an occupied seat, and keeps history when a used seat is deleted', async () => {
    const started = await request(app)
      .post('/api/sessions/start')
      .set(as(ctx.customer.token))
      .send({ storeId: ctx.store.id, seatId: ctx.seat.id, peopleCount: 1, gender: 'NO_ANSWER', entryMethod: 'QR', entryToken: createSeatQrToken(ctx.seat.id) })
      .expect(201);
    await request(app).delete(`/api/admin/seats/${ctx.seat.id}`).set(as(ctx.admin.token)).expect(409);

    await request(app).post(`/api/sessions/${started.body.id}/end`).set(as(ctx.customer.token)).expect(200);
    await request(app).delete(`/api/admin/seats/${ctx.seat.id}`).set(as(ctx.admin.token)).expect(204);

    const history = await request(app).get('/api/history/me').set(as(ctx.customer.token)).expect(200);
    expect(history.body).toHaveLength(1);
    expect(history.body[0]).toMatchObject({ seatCode: 'A1', storeName: 'テスト店', sessionId: null });
  });
});

describe('admin: Wi-Fi of the own store', () => {
  const url = '/api/admin/wifi';

  it('registers, edits and deletes a Wi-Fi used by this store', async () => {
    const created = await request(app)
      .post(url)
      .set(as(ctx.admin.token))
      .send({ name: 'Seatly_Shibuya', addresses: ['203.0.113.5', '2001:db8:1::/48'] })
      .expect(201);
    expect(created.body).toMatchObject({ name: 'Seatly_Shibuya', addresses: ['203.0.113.5', '2001:db8:1::/48'], includesClient: false });

    await request(app).patch(`${url}/${created.body.id}`).set(as(ctx.admin.token)).send({ name: 'Seatly_Shibuya_5G', addresses: ['10.1.0.0/16'] }).expect(200);

    const list = await request(app).get(url).set(as(ctx.admin.token)).expect(200);
    expect(list.body.networks.map((n: { name: string }) => n.name)).toEqual(['Seatly_Shibuya_5G', 'テストWi-Fi']);
    expect(list.body.clientIp).toBe('127.0.0.1');
    const settings = await request(app).get('/api/admin/store/entry-settings').set(as(ctx.admin.token)).expect(200);
    expect(settings.body.wifiNetworks.map((n: { name: string }) => n.name)).toEqual(['Seatly_Shibuya_5G', 'テストWi-Fi']);

    await request(app).delete(`${url}/${created.body.id}`).set(as(ctx.admin.token)).expect(204);
    expect(await prisma.wifiNetwork.count({ where: { storeId: ctx.store.id } })).toBe(1);
  });

  it('hides the Wi-Fi of other stores and allows the same name there', async () => {
    const other = await prisma.store.create({ data: { name: '別店', layoutJson: '{}', wifiNetworks: { create: { name: 'テストWi-Fi', addresses: '10.9.0.1' } } } });
    const foreign = await prisma.wifiNetwork.findFirstOrThrow({ where: { storeId: other.id } });
    const list = await request(app).get(url).set(as(ctx.admin.token)).expect(200);
    expect(list.body.networks).toHaveLength(1);
    await request(app).patch(`${url}/${foreign.id}`).set(as(ctx.admin.token)).send({ name: 'x', addresses: ['10.0.0.1'] }).expect(404);
    await request(app).delete(`${url}/${foreign.id}`).set(as(ctx.admin.token)).expect(404);
  });

  it('rejects bad input, duplicate names and the staff screen', async () => {
    await request(app).post(url).set(as(ctx.admin.token)).send({ name: 'x', addresses: [] }).expect(400);
    await request(app).post(url).set(as(ctx.admin.token)).send({ name: 'x', addresses: ['not-an-ip'] }).expect(400);
    await request(app).post(url).set(as(ctx.admin.token)).send({ name: 'テストWi-Fi', addresses: ['10.0.0.1'] }).expect(409);
    await request(app).get(url).set(as(ctx.staff.token)).expect(403);
  });
});
