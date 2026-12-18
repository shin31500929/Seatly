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
  await prisma.store.deleteMany();
  await prisma.wifiNetwork.deleteMany();
  await prisma.user.deleteMany();
  await prisma.stampDesign.deleteMany();
}

async function setup() {
  await reset();
  emit.mockClear();
  const store = await prisma.store.create({
    data: { name: 'テスト店', layoutJson: '{}', wifiNetworks: { create: { name: 'テストWi-Fi', addresses: '127.0.0.1,::1' } } },
  });
  const seat = await prisma.seat.create({ data: { storeId: store.id, code: 'A1', type: SeatType.COUNTER, x: 0, y: 0 } });
  const mk = async (email: string, role: Role) => {
    const user = await prisma.user.create({ data: { email, passwordHash: 'x', name: email.split('@')[0], role } });
    return { user, token: signJwt({ id: user.id, role, email, name: user.name }) };
  };
  return {
    store,
    seat,
    customer: await mk('c@test.local', Role.USER),
    staff: await mk('s@test.local', Role.STAFF),
    admin: await mk('a@test.local', Role.ADMIN),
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
    expect(saved).toMatchObject({ email: null, passwordHash: null, birthDate: '1990-04-01' });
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

  it('does not let staff log in through the customer page', async () => {
    await prisma.user.update({ where: { id: ctx.staff.user.id }, data: { nameKey: '店員', birthDate: '1990-01-01' } });
    await login({ name: '店員', birthDate: '1990-01-01' }).expect(401);
  });

  it('does not give customers a password or a staff role', async () => {
    await register(hanako).expect(201);
    const user = await prisma.user.findFirstOrThrow({ where: { nameKey: '山田花子' } });
    const patch = (body: object) => request(app).patch(`/api/admin/users/${user.id}`).set(as(ctx.admin.token)).send(body);
    await patch({ password: 'long-password' }).expect(400);
    expect((await patch({ role: 'STAFF' }).expect(400)).body.message).toBe('Customer account has no email');
    await patch({ name: '佐藤 花子' }).expect(200);
    await login({ name: '佐藤花子', birthDate: hanako.birthDate }).expect(200);
  });
});

describe('admin: stores and seats', () => {
  it('is admin only', async () => {
    await request(app).post('/api/admin/stores').set(as(ctx.staff.token)).send({ name: '新店' }).expect(403);
    await request(app).get('/api/admin/users').set(as(ctx.customer.token)).expect(403);
    await request(app).get('/api/admin/users').expect(401);
  });

  it('creates, renames and deletes an empty store', async () => {
    const created = await request(app).post('/api/admin/stores').set(as(ctx.admin.token)).send({ name: '新宿店' }).expect(201);
    await request(app).patch(`/api/admin/stores/${created.body.id}`).set(as(ctx.admin.token)).send({ name: '新宿南口店' }).expect(200);
    const list = await request(app).get('/api/stores').set(as(ctx.customer.token)).expect(200);
    expect(list.body.map((s: { name: string }) => s.name)).toContain('新宿南口店');
    // 新しい店舗は店舗Wi-Fi未登録＝チェックイン不可の状態で作られる
    const saved = await prisma.store.findUniqueOrThrow({ where: { id: created.body.id } });
    const wifi = await prisma.wifiNetwork.count({ where: { stores: { some: { id: saved.id } } } });
    expect(wifi).toBe(0);
    await request(app).delete(`/api/admin/stores/${created.body.id}`).set(as(ctx.admin.token)).expect(204);
  });

  it('deletes a store with its seats but keeps usage history', async () => {
    const started = await request(app)
      .post('/api/sessions/start')
      .set(as(ctx.customer.token))
      .send({ storeId: ctx.store.id, seatId: ctx.seat.id, peopleCount: 1, gender: 'NO_ANSWER', entryMethod: 'QR', entryToken: createSeatQrToken(ctx.seat.id) })
      .expect(201);
    // 利用中の席があるあいだは削除できない
    await request(app).delete(`/api/admin/stores/${ctx.store.id}`).set(as(ctx.admin.token)).expect(409);
    expect(await prisma.store.count({ where: { id: ctx.store.id } })).toBe(1);

    await request(app).post(`/api/sessions/${started.body.id}/end`).set(as(ctx.customer.token)).expect(200);
    await request(app).delete(`/api/admin/stores/nope`).set(as(ctx.admin.token)).expect(404);
    await request(app).delete(`/api/admin/stores/${ctx.store.id}`).set(as(ctx.admin.token)).expect(204);

    expect(await prisma.seat.count({ where: { storeId: ctx.store.id } })).toBe(0);
    expect(emit).toHaveBeenCalledWith('store:layout-changed', { storeId: ctx.store.id });
    // 店舗Wi-Fiは他の店舗でも使えるので残す
    expect(await prisma.wifiNetwork.count()).toBe(1);
    const history = await request(app).get('/api/history/me').set(as(ctx.customer.token)).expect(200);
    expect(history.body).toHaveLength(1);
    expect(history.body[0]).toMatchObject({ seatCode: 'A1', storeName: 'テスト店', sessionId: null });
  });

  it('refuses to delete a store while a seat is away', async () => {
    await prisma.seat.update({ where: { id: ctx.seat.id }, data: { state: 'AWAY' } });
    await request(app).delete(`/api/admin/stores/${ctx.store.id}`).set(as(ctx.admin.token)).expect(409);
  });

  it('adds, edits and deletes seats and tells clients to reload the map', async () => {
    const created = await request(app)
      .post(`/api/admin/stores/${ctx.store.id}/seats`)
      .set(as(ctx.admin.token))
      .send({ code: 'S-01', type: 'TABLE', x: 120, y: 60 })
      .expect(201);
    expect(created.body).toMatchObject({ code: 'S-01', state: 'VACANT' });
    expect(emit).toHaveBeenCalledWith('store:layout-changed', { storeId: ctx.store.id });

    await request(app).patch(`/api/admin/seats/${created.body.id}`).set(as(ctx.admin.token)).send({ x: 200 }).expect(200);
    await request(app).patch(`/api/admin/seats/${created.body.id}`).set(as(ctx.admin.token)).send({ code: 'A1' }).expect(409);
    await request(app)
      .post(`/api/admin/stores/${ctx.store.id}/seats`)
      .set(as(ctx.admin.token))
      .send({ code: 'A1', type: 'COUNTER', x: 0, y: 0 })
      .expect(409);
    await request(app)
      .post(`/api/admin/stores/${ctx.store.id}/seats`)
      .set(as(ctx.admin.token))
      .send({ code: 'bad code!', type: 'COUNTER', x: 0, y: 0 })
      .expect(400);

    await request(app).delete(`/api/admin/seats/${created.body.id}`).set(as(ctx.admin.token)).expect(204);
    expect(await prisma.seat.count({ where: { storeId: ctx.store.id } })).toBe(1);
  });

  it('saves the floor plan: floor size and every seat position at once, even for occupied seats', async () => {
    await prisma.store.update({ where: { id: ctx.store.id }, data: { layoutJson: JSON.stringify({ width: 360, height: 640, bg: '/x.svg' }) } });
    const b = await prisma.seat.create({ data: { storeId: ctx.store.id, code: 'B1', type: SeatType.TABLE, x: 60, y: 0, state: 'IN_USE' } });
    const url = `/api/admin/stores/${ctx.store.id}/layout`;
    const body = { width: 400, height: 300, seats: [{ id: ctx.seat.id, x: 16, y: 200 }, { id: b.id, x: 320, y: 24 }] };

    await request(app).put(url).set(as(ctx.staff.token)).send(body).expect(403);
    await request(app).put(url).set(as(ctx.admin.token)).send(body).expect(200);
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
    await request(app).put(`/api/admin/stores/nope/layout`).set(as(ctx.admin.token)).send(body).expect(404);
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

describe('admin: accounts', () => {
  it('lists accounts with admins and staff first, and searches', async () => {
    const all = await request(app).get('/api/admin/users').set(as(ctx.admin.token)).expect(200);
    expect(all.body.map((u: { role: string }) => u.role)).toEqual(['ADMIN', 'STAFF', 'USER']);
    expect(all.body[0]).not.toHaveProperty('passwordHash');
    const found = await request(app).get('/api/admin/users?q=s%40test').set(as(ctx.admin.token)).expect(200);
    expect(found.body.map((u: { email: string }) => u.email)).toEqual(['s@test.local']);
  });

  it('leaves guests out of the account list', async () => {
    await request(app).post('/api/auth/guest').expect(201);
    const all = await request(app).get('/api/admin/users').set(as(ctx.admin.token)).expect(200);
    expect(all.body.map((u: { name: string }) => u.name)).not.toContain('ゲスト');
  });

  it('creates a staff account that can log in', async () => {
    await request(app)
      .post('/api/admin/users')
      .set(as(ctx.admin.token))
      .send({ name: '新人', email: 'new@test.local', password: 'staff-pass', role: 'STAFF' })
      .expect(201);
    const login = await request(app).post('/api/auth/login').send({ email: 'new@test.local', password: 'staff-pass' }).expect(200);
    expect(login.body.role).toBe('STAFF');
    await request(app)
      .post('/api/admin/users')
      .set(as(ctx.admin.token))
      .send({ name: '重複', email: 'new@test.local', password: 'staff-pass', role: 'STAFF' })
      .expect(409);
  });

  it('takes away staff access at once when the role is removed', async () => {
    await request(app).get(`/api/staff/stores/${ctx.store.id}/seats`).set(as(ctx.staff.token)).expect(200);
    await request(app).patch(`/api/admin/users/${ctx.staff.user.id}`).set(as(ctx.admin.token)).send({ role: 'USER' }).expect(200);
    // 同じトークンのままでも、DB の権限で判定されるので店員 API は使えなくなる
    await request(app).get(`/api/staff/stores/${ctx.store.id}/seats`).set(as(ctx.staff.token)).expect(403);
  });

  it('resets a password and refuses to demote yourself', async () => {
    await request(app).patch(`/api/admin/users/${ctx.customer.user.id}`).set(as(ctx.admin.token)).send({ password: 'new-password' }).expect(200);
    await request(app).post('/api/auth/login').send({ email: 'c@test.local', password: 'new-password' }).expect(200);
    await request(app).patch(`/api/admin/users/${ctx.admin.user.id}`).set(as(ctx.admin.token)).send({ role: 'STAFF' }).expect(400);
    await request(app).patch(`/api/admin/users/${ctx.admin.user.id}`).set(as(ctx.admin.token)).send({ name: '店長' }).expect(200);
  });
});

describe('role-specific login pages', () => {
  beforeEach(async () => {
    const hash = await bcrypt.hash('login-pass', 4);
    await prisma.user.updateMany({ data: { passwordHash: hash } });
  });
  const login = (email: string, portal?: string) =>
    request(app).post('/api/auth/login').send({ email, password: 'login-pass', portal });

  it('lets each role in only through its own page (admins may use the staff page)', async () => {
    await login('c@test.local', 'user').expect(200);
    await login('s@test.local', 'staff').expect(200);
    await login('a@test.local', 'staff').expect(200);
    await login('a@test.local', 'admin').expect(200);

    const wrong = await login('s@test.local', 'user').expect(403);
    expect(wrong.body).toMatchObject({ message: 'Wrong login page', role: 'STAFF' });
    expect(wrong.body.token).toBeUndefined();
    await login('c@test.local', 'staff').expect(403);
    await login('c@test.local', 'admin').expect(403);
    await login('s@test.local', 'admin').expect(403);
  });

  it('does not reveal the role when the password is wrong', async () => {
    const res = await request(app)
      .post('/api/auth/login')
      .send({ email: 's@test.local', password: 'wrong-pass', portal: 'user' })
      .expect(401);
    expect(res.body.role).toBeUndefined();
  });

  it('still accepts logins that name no page', async () => {
    await login('s@test.local').expect(200);
  });
});

describe('admin Wi-Fi registry', () => {
  const url = '/api/admin/wifi';

  it('registers, edits and deletes a Wi-Fi, and shows which stores use it', async () => {
    const created = await request(app)
      .post(url)
      .set(as(ctx.admin.token))
      .send({ name: 'Seatly_Shibuya', addresses: ['203.0.113.5', '2001:db8:1::/48'] })
      .expect(201);
    expect(created.body).toMatchObject({ name: 'Seatly_Shibuya', addresses: ['203.0.113.5', '2001:db8:1::/48'], includesClient: false });

    await request(app)
      .put(`/api/admin/stores/${ctx.store.id}/entry-settings`)
      .set(as(ctx.admin.token))
      .send({ entryOpenTime: null, entryCloseTime: null, wifiIds: [created.body.id] })
      .expect(200);

    await request(app)
      .patch(`${url}/${created.body.id}`)
      .set(as(ctx.admin.token))
      .send({ name: 'Seatly_Shibuya_5G', addresses: ['127.0.0.1'] })
      .expect(200);

    const list = await request(app).get(url).set(as(ctx.admin.token)).expect(200);
    const item = list.body.networks.find((n: { id: string }) => n.id === created.body.id);
    expect(item).toMatchObject({ name: 'Seatly_Shibuya_5G', addresses: ['127.0.0.1'], includesClient: true });
    expect(item.stores).toEqual([{ id: ctx.store.id, name: 'テスト店' }]);
    expect(list.body.clientIp).toBe('127.0.0.1');

    await request(app).delete(`${url}/${created.body.id}`).set(as(ctx.admin.token)).expect(204);
    const store = await prisma.store.findUniqueOrThrow({ where: { id: ctx.store.id }, include: { wifiNetworks: true } });
    // 削除したWi-Fiは店舗の選択からも外れる
    expect(store.wifiNetworks).toEqual([]);
  });

  it('rejects bad input, duplicate names and non-admins', async () => {
    await request(app).post(url).set(as(ctx.admin.token)).send({ name: 'x', addresses: [] }).expect(400);
    await request(app).post(url).set(as(ctx.admin.token)).send({ name: 'x', addresses: ['not-an-ip'] }).expect(400);
    await request(app).post(url).set(as(ctx.admin.token)).send({ name: 'テストWi-Fi', addresses: ['10.0.0.1'] }).expect(409);
    await request(app).get(url).set(as(ctx.staff.token)).expect(403);
  });
});

