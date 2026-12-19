import { api, ApiError, getToken } from './api';

/**
 * スマホ・PCへのプッシュ通知（Web Push）。
 * 画面を閉じていても、残り時間のお知らせ（10分・5分）や自動解放を端末の通知で受け取れる。
 *
 * - iPhone/iPad は、Safari の「ホーム画面に追加」から開いたときだけ使える（iOS 16.4 以降）。
 * - https（または localhost）で開いたときだけ使える。
 */

export type PushState =
  | 'loading'
  /** このブラウザは通知に対応していない */
  | 'unsupported'
  /** iPhone/iPad で、ホーム画面に追加していない */
  | 'needs-install'
  /** http で開いている（https でないと通知は使えない） */
  | 'insecure'
  /** 端末の設定で通知がブロックされている */
  | 'denied'
  | 'off'
  | 'on';

export function registerServiceWorker(): void {
  if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
  navigator.serviceWorker.register('/sw.js').catch(() => undefined);
}

function isIos(): boolean {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

function isStandalone(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
}

function supported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

async function currentSubscription(): Promise<PushSubscription | null> {
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

/** この端末の通知の状態。サーバーにこの人の宛先として登録済みのときだけ 'on'。 */
export async function readPushState(): Promise<PushState> {
  if (!window.isSecureContext) return 'insecure';
  if (isIos() && !isStandalone()) return 'needs-install';
  if (!supported()) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  if (Notification.permission !== 'granted') return 'off';
  const sub = await currentSubscription();
  if (!sub) return 'off';
  const { active } = await api<{ active: boolean }>('/api/push/subscriptions/status', { method: 'POST', body: { endpoint: sub.endpoint } });
  return active ? 'on' : 'off';
}

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> {
  const base64 = (value + '='.repeat((4 - (value.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

function sameKey(sub: PushSubscription, key: Uint8Array): boolean {
  const current = sub.options.applicationServerKey;
  if (!current) return false;
  const a = new Uint8Array(current);
  return a.length === key.length && a.every((v, i) => v === key[i]);
}

/** 通知をオンにする。ボタンを押したときに呼ぶ（通知の許可を聞くのはボタン操作の中でないとできない端末がある）。 */
export async function enablePush(): Promise<PushState> {
  const permission = await Notification.requestPermission();
  if (permission === 'denied') return 'denied';
  if (permission !== 'granted') return 'off';

  const { publicKey } = await api<{ publicKey: string | null }>('/api/push/public-key');
  if (!publicKey) throw new ApiError(503, 'サーバーの通知の設定が完了していないため、通知をオンにできません。');
  const key = base64UrlToBytes(publicKey);

  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  // サーバーの鍵が変わっていたら作り直す
  if (sub && !sameKey(sub, key)) {
    await sub.unsubscribe();
    sub = null;
  }
  sub ??= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  await api('/api/push/subscriptions', { method: 'POST', body: sub.toJSON() });
  return 'on';
}

/** 通知をオフにする（この端末だけ）。 */
export async function disablePush(token: string | null = getToken()): Promise<void> {
  if (!supported() || !window.isSecureContext) return;
  const sub = await currentSubscription();
  if (!sub) return;
  await api('/api/push/subscriptions', { method: 'DELETE', body: { endpoint: sub.endpoint }, token });
  await sub.unsubscribe();
}

/** ログアウトするとき、この端末にその人の通知が届かないようにする。ログインを消す前に呼ぶ（トークンを先に受け取る）。 */
export function forgetPushOnLogout(): void {
  const token = getToken('user');
  if (!token) return;
  disablePush(token).catch(() => undefined);
}
