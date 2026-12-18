import { portalForPath, type Portal } from './portal';

export const API_URL: string = import.meta.env.VITE_API_URL ?? 'http://localhost:3001';

/**
 * ログインは画面（お客さま・店員画面・管理画面）ごとに別々に保存する。
 * 同じブラウザで店員画面と管理画面を同時に開いても、あとからログインした方に前のログインが上書きされない。
 */
export function tokenKey(portal: Portal): string {
  return `seatly.token.${portal}`;
}

/** 今開いている画面（URL）のログイン。 */
export function currentPortal(): Portal {
  return portalForPath(window.location.pathname);
}

export function getToken(portal: Portal = currentPortal()): string | null {
  return localStorage.getItem(tokenKey(portal));
}

export function setToken(portal: Portal, token: string | null): void {
  if (token) localStorage.setItem(tokenKey(portal), token);
  else localStorage.removeItem(tokenKey(portal));
}

export class ApiError extends Error {
  readonly status: number;
  /** サーバーが返した JSON 本文（エラー時の追加情報用） */
  readonly body: unknown;
  constructor(status: number, message: string, body: unknown = null) {
    super(message);
    this.status = status;
    this.body = body;
  }
}

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(handler: (() => void) | null): void {
  onUnauthorized = handler;
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const token = getToken();
  const headers: Record<string, string> = {};
  if (init.body !== undefined) headers['content-type'] = 'application/json';
  if (token) headers.authorization = `Bearer ${token}`;

  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: init.method ?? 'GET',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  } catch {
    throw new ApiError(0, 'サーバーに接続できません。通信状況を確認してください。');
  }

  if (res.status === 401 && token) onUnauthorized?.();

  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const raw = data && typeof data.message === 'string' ? data.message : '';
    throw new ApiError(res.status, translateError(res.status, raw), data);
  }
  return data as T;
}

const ERROR_MESSAGES: Record<string, string> = {
  'Invalid customer credentials': 'お名前または生年月日が違います。はじめての方は「新規登録」から登録してください。',
  'Already registered': 'このお名前と生年月日はすでに登録されています。ログインしてください。',
  'Invalid credentials': 'IDまたはパスワードが違います。',
  'ID already used': 'このIDはすでに使われています。別のIDにしてください。',
  'Wrong current password': '今のパスワードが違います。',
  'Seat not vacant': 'この席はすでに他の方が利用しています。空いている席のQRコードを読み取ってください。',
  'Already using a seat': 'すでに利用中の席があります。',
  'Seats do not fit the party size': '人数に合う席数ではありません。人数分の席（人数以上の最初の偶数人数分まで）を選んでください。',
  'Entry authentication failed': '席のQRコードを確認できませんでした。利用する席のQRコードを読み取り直してください。',
  'Unknown seat QR code': 'このQRコードの席は見つかりませんでした。席に貼ってあるQRコードを読み取り直してください。',
  'No more extensions': '延長できる回数の上限に達しています。',
  'Too early to extend': '延長は利用時間の残りが少なくなってからできます。',
  'Return to your seat to extend': '延長するには、席に戻ってから操作してください。',
  'Not on store Wi-Fi': '店舗のWi-Fiに接続してから、もう一度お試しください。モバイル回線のままでは席の確保・延長はできません。',
  'Outside entry hours': '現在は席の受付時間外のため、利用を開始できません。',
  'Store Wi-Fi not configured': 'この店舗はWi-Fiの設定が完了していないため、利用を開始できません。店員にお声がけください。',
  'Wi-Fi name already used': '同じ名前のWi-Fiがすでに登録されています。別の名前にしてください。',
  'Wi-Fi not found': 'このWi-Fiは削除されています。画面を更新してください。',
  'Unknown Wi-Fi': '選んだWi-Fiの一部が削除されています。画面を更新してから選び直してください。',
  'Invalid entry settings': '入力内容を確認してください（時刻は HH:MM、Wi-FiはIPアドレスまたはCIDR）。',
  'Seat not found': '席が見つかりません。',
  'Session not found': '利用情報が見つかりません。画面を更新してください。',
  'Session already ended': 'この利用はすでに終了しています。',
  'Time limit exceeded; seat was released': '離席時間（30分）を過ぎたため、お席は解放されました。',
  'Session is no longer active': 'この利用はすでに終了しています。画面を更新してください。',
  'Session is no longer away': 'この利用はすでに終了しています。画面を更新してください。',
  'Store not found': '店舗が見つかりません。',
  'Invalid registration': '入力内容を確認してください。',
  'Seat code already exists': 'この席番号はすでに使われています。',
  'Seat is in use': '利用中・離席中の席は削除できません。空席になってから削除してください。',
  'Store has seats in use': '利用中・離席中の席がある店舗は削除できません。全員の利用が終わってから削除してください。',
  Forbidden: 'この操作を行う権限がありません。',
};

function translateError(status: number, raw: string): string {
  if (ERROR_MESSAGES[raw]) return ERROR_MESSAGES[raw];
  if (status === 400) return '入力内容を確認してください。';
  if (status === 401) return 'ログインの有効期限が切れました。もう一度ログインしてください。';
  if (status === 429) return 'アクセスが集中しています。少し待ってからお試しください。';
  return 'エラーが発生しました。時間をおいて再度お試しください。';
}
