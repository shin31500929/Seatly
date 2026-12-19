import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { generateVAPIDKeys, sendNotification, WebPushError } from 'web-push';
import { z } from 'zod';
import { prisma } from './lib/prisma.js';

/**
 * スマホ・PCへのプッシュ通知（Web Push）。画面を閉じていても、期限の通知や自動解放を端末の通知で届ける。
 *
 * 送信には VAPID 鍵が必要。本番は環境変数 VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY / VAPID_SUBJECT を設定する。
 * 開発中（NODE_ENV が production 以外）で未設定なら、最初の起動時に鍵を作って backend/.vapid-keys.json に保存し、
 * 次回からも同じ鍵を使う（鍵が変わると、登録済みの端末に届かなくなるため）。
 */

type VapidKeys = { publicKey: string; privateKey: string; subject: string };

const DEV_KEY_FILE = fileURLToPath(new URL('../.vapid-keys.json', import.meta.url));
const DEFAULT_SUBJECT = 'mailto:seatly@example.com';

let cached: VapidKeys | null | undefined;

export function vapidKeys(): VapidKeys | null {
  if (cached !== undefined) return cached;
  const subject = process.env.VAPID_SUBJECT || DEFAULT_SUBJECT;
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    cached = { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY, subject };
  } else if (process.env.NODE_ENV === 'production') {
    console.warn('VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY が未設定のため、プッシュ通知は送信しません');
    cached = null;
  } else if (process.env.NODE_ENV === 'test') {
    cached = { ...generateVAPIDKeys(), subject };
  } else {
    cached = { ...loadOrCreateDevKeys(), subject };
  }
  return cached;
}

function loadOrCreateDevKeys(): { publicKey: string; privateKey: string } {
  if (existsSync(DEV_KEY_FILE)) {
    const saved = JSON.parse(readFileSync(DEV_KEY_FILE, 'utf8')) as { publicKey: string; privateKey: string };
    if (saved.publicKey && saved.privateKey) return saved;
  }
  const keys = generateVAPIDKeys();
  writeFileSync(DEV_KEY_FILE, JSON.stringify(keys, null, 2));
  console.log(`プッシュ通知用の開発用VAPID鍵を作成しました: ${DEV_KEY_FILE}`);
  return keys;
}

/**
 * ブラウザのプッシュサービス（Chrome/Android: FCM、iPhone/Mac Safari: Apple、Firefox: Mozilla、Edge: Windows）。
 * サーバーは登録された宛先URLへ送信するので、ほかのURL（社内のサーバーなど）は宛先として受け付けない。
 */
const PUSH_SERVICE_HOSTS = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'web.push.apple.com',
  'updates.push.services.mozilla.com',
  'push.services.mozilla.com',
];
const PUSH_SERVICE_SUFFIXES = ['.push.apple.com', '.notify.windows.com', '.push.services.mozilla.com'];

export function isPushServiceUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.port !== '') return false;
  const host = url.hostname.toLowerCase();
  return PUSH_SERVICE_HOSTS.includes(host) || PUSH_SERVICE_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

export const pushSubscriptionSchema = z.object({
  endpoint: z.string().max(2000).refine(isPushServiceUrl, 'Unsupported push service'),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
});

/** この端末（宛先）をこの人の通知先にする。同じ端末にほかの人が登録していたら付け替える。 */
export async function saveSubscription(userId: string, sub: z.infer<typeof pushSubscriptionSchema>) {
  const data = { userId, p256dh: sub.keys.p256dh, auth: sub.keys.auth };
  await prisma.pushSubscription.upsert({
    where: { endpoint: sub.endpoint },
    create: { endpoint: sub.endpoint, ...data },
    update: data,
  });
}

export async function removeSubscription(userId: string, endpoint: string) {
  await prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
}

/** 通知を開いたときに表示する画面 */
const OPEN_URL = '/';

/**
 * その人が通知をオンにしている全端末へプッシュ通知を送る。
 * もう使えない宛先（アプリを削除した・通知をオフにした等で 404/410）は削除する。
 */
export async function sendPushToUser(userId: string, kind: string, message: string): Promise<void> {
  const keys = vapidKeys();
  if (!keys) return;
  const subs = await prisma.pushSubscription.findMany({ where: { userId } });
  if (subs.length === 0) return;

  const payload = JSON.stringify({ title: 'Seatly', body: message, kind, url: OPEN_URL });
  await Promise.all(
    subs.map(async (sub) => {
      try {
        await sendNotification({ endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload, {
          vapidDetails: keys,
          // 30分以内に届けられなければ捨てる（期限の通知は遅れて届いても意味がないため）
          TTL: 30 * 60,
          urgency: 'high',
          timeout: 10_000,
        });
      } catch (err) {
        if (err instanceof WebPushError && (err.statusCode === 404 || err.statusCode === 410)) {
          await prisma.pushSubscription.deleteMany({ where: { id: sub.id } });
          return;
        }
        console.warn('プッシュ通知の送信に失敗しました', err instanceof WebPushError ? err.statusCode : err);
      }
    }),
  );
}
