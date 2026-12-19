import { beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { Role } from '@prisma/client';

vi.mock('../socket.js', () => ({ getSocket: () => ({ emit: vi.fn(), to: () => ({ emit: vi.fn() }) }), userRoom: (id: string) => `user:${id}` }));

const sendNotification = vi.fn();
vi.mock('web-push', async (importOriginal) => ({ ...(await importOriginal<typeof import('web-push')>()), sendNotification }));

const { WebPushError } = await import('web-push');
const { prisma } = await import('../lib/prisma.js');
const { app } = await import('../app.js');
const { signJwt } = await import('../auth.js');
const { isPushServiceUrl, sendPushToUser } = await import('../push.js');

const subscription = (endpoint = 'https://fcm.googleapis.com/fcm/send/abc123') => ({
  endpoint,
  keys: { p256dh: 'BPublicKeyOfTheBrowser', auth: 'authSecret' },
});

let users: { id: string; token: string }[];
beforeEach(async () => {
  sendNotification.mockReset();
  sendNotification.mockResolvedValue({ statusCode: 201 });
  await prisma.pushSubscription.deleteMany();
  await prisma.notification.deleteMany();
  await prisma.stampAcquisition.deleteMany();
  await prisma.usageHistory.deleteMany();
  await prisma.session.deleteMany();
  await prisma.seat.deleteMany();
  await prisma.store.deleteMany();
  await prisma.user.deleteMany();
  const created = await Promise.all(['p1', 'p2'].map((name) => prisma.user.create({ data: { name } })));
  users = created.map((u) => ({ id: u.id, token: signJwt({ id: u.id, role: Role.USER, name: u.name, portal: 'user' }) }));
});

const subscribe = (token: string, body: object) =>
  request(app).post('/api/push/subscriptions').set('Authorization', `Bearer ${token}`).send(body);

describe('push notifications', () => {
  it('hands out the VAPID public key', async () => {
    const res = await request(app).get('/api/push/public-key').expect(200);
    expect(res.body.publicKey).toMatch(/^[A-Za-z0-9_-]{80,}$/);
  });

  it('only accepts browser push services as destinations', () => {
    expect(isPushServiceUrl('https://fcm.googleapis.com/fcm/send/x')).toBe(true);
    expect(isPushServiceUrl('https://web.push.apple.com/abc')).toBe(true);
    expect(isPushServiceUrl('https://updates.push.services.mozilla.com/wpush/v2/x')).toBe(true);
    expect(isPushServiceUrl('https://db5p.notify.windows.com/w/?token=x')).toBe(true);
    expect(isPushServiceUrl('http://fcm.googleapis.com/fcm/send/x')).toBe(false);
    expect(isPushServiceUrl('https://fcm.googleapis.com:8443/x')).toBe(false);
    expect(isPushServiceUrl('https://localhost/x')).toBe(false);
    expect(isPushServiceUrl('https://evil.example.com/push.apple.com')).toBe(false);
  });

  it('requires login and a valid subscription', async () => {
    await request(app).post('/api/push/subscriptions').send(subscription()).expect(401);
    await subscribe(users[0].token, subscription('http://10.0.0.1/hook')).expect(400);
    await subscribe(users[0].token, { endpoint: 'https://fcm.googleapis.com/x' }).expect(400);
  });

  it('sends a notice to every device the person turned notifications on for', async () => {
    await subscribe(users[0].token, subscription('https://fcm.googleapis.com/fcm/send/phone')).expect(201);
    await subscribe(users[0].token, subscription('https://web.push.apple.com/mac')).expect(201);
    await subscribe(users[1].token, subscription('https://fcm.googleapis.com/fcm/send/other')).expect(201);

    await sendPushToUser(users[0].id, 'usage_10', '利用終了まで10分です');

    expect(sendNotification).toHaveBeenCalledTimes(2);
    const endpoints = sendNotification.mock.calls.map((c) => c[0].endpoint).sort();
    expect(endpoints).toEqual(['https://fcm.googleapis.com/fcm/send/phone', 'https://web.push.apple.com/mac']);
    const [sub, payload, options] = sendNotification.mock.calls[0];
    expect(sub.keys).toEqual({ p256dh: 'BPublicKeyOfTheBrowser', auth: 'authSecret' });
    expect(JSON.parse(payload)).toEqual({ title: 'Seatly', body: '利用終了まで10分です', kind: 'usage_10', url: '/' });
    expect(options.vapidDetails.publicKey).toBeTruthy();
  });

  it('moves a device to whoever turned notifications on there last', async () => {
    await subscribe(users[0].token, subscription()).expect(201);
    await subscribe(users[1].token, subscription()).expect(201);
    await sendPushToUser(users[0].id, 'away_10', '離席終了まで10分です');
    expect(sendNotification).not.toHaveBeenCalled();
    await sendPushToUser(users[1].id, 'away_10', '離席終了まで10分です');
    expect(sendNotification).toHaveBeenCalledTimes(1);
  });

  it('stops sending after notifications are turned off', async () => {
    await subscribe(users[0].token, subscription()).expect(201);
    // ほかの人は消せない
    await request(app).delete('/api/push/subscriptions').set('Authorization', `Bearer ${users[1].token}`).send({ endpoint: subscription().endpoint }).expect(200);
    expect(await prisma.pushSubscription.count()).toBe(1);
    await request(app).delete('/api/push/subscriptions').set('Authorization', `Bearer ${users[0].token}`).send({ endpoint: subscription().endpoint }).expect(200);
    await sendPushToUser(users[0].id, 'usage_5', '利用終了まで5分です');
    expect(sendNotification).not.toHaveBeenCalled();
  });

  it('forgets devices the push service says are gone', async () => {
    await subscribe(users[0].token, subscription()).expect(201);
    sendNotification.mockRejectedValueOnce(new WebPushError('Gone', 410, {}, '', subscription().endpoint));
    await sendPushToUser(users[0].id, 'usage_5', '利用終了まで5分です');
    expect(await prisma.pushSubscription.count()).toBe(0);
  });

  it('keeps the device when sending fails for another reason', async () => {
    await subscribe(users[0].token, subscription()).expect(201);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    sendNotification.mockRejectedValueOnce(new WebPushError('Server error', 500, {}, '', subscription().endpoint));
    await sendPushToUser(users[0].id, 'usage_5', '利用終了まで5分です');
    expect(await prisma.pushSubscription.count()).toBe(1);
    warn.mockRestore();
  });

  it('pushes the deadline notices the scheduler sends', async () => {
    await subscribe(users[0].token, subscription()).expect(201);
    const { notifyUser } = await import('../notifications.js');
    await notifyUser(users[0].id, 'released_usage_limit', 'ご利用時間が終了したため、お席を解放しました');
    await vi.waitFor(() => expect(sendNotification).toHaveBeenCalledTimes(1));
    expect(JSON.parse(sendNotification.mock.calls[0][1]).kind).toBe('released_usage_limit');
  });
});
