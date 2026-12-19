import type { Portal } from './portal';

/**
 * ログインの保存場所。
 *
 * - タブごとのログインは sessionStorage に持つ。別のタブであとから（同じ画面でも、別のアカウントで）ログインしても、
 *   このタブのログインは上書きされず、そのまま使える。リロードしても消えない。
 * - いちばん新しいログインは localStorage にも残し、新しく開いたタブはそれを引き継いで始まる
 *   （毎回ログインし直さなくてよい）。引き継ぐのはタブを開いたときの1回だけ。
 */
const PORTAL_LIST: Portal[] = ['user', 'staff', 'admin'];
const TAB_INIT_KEY = 'seatly.tabInitialized';

export const tokenKey = (portal: Portal) => `seatly.token.${portal}`;
export const userKey = (portal: Portal) => `seatly.user.${portal}`;

// 以前は1つのログインを全画面で共有していた。古い保存内容は使わない
localStorage.removeItem('seatly.token');
localStorage.removeItem('seatly.user');

// 新しいタブ：最新のログインを引き継ぐ（このタブで一度でも初期化済みなら、リロードしても引き継ぎ直さない）
if (!sessionStorage.getItem(TAB_INIT_KEY)) {
  for (const p of PORTAL_LIST) {
    for (const key of [tokenKey(p), userKey(p)]) {
      const v = localStorage.getItem(key);
      if (v !== null) sessionStorage.setItem(key, v);
    }
  }
  sessionStorage.setItem(TAB_INIT_KEY, '1');
}

export function readLogin(portal: Portal): { token: string | null; userJson: string | null } {
  return { token: sessionStorage.getItem(tokenKey(portal)), userJson: sessionStorage.getItem(userKey(portal)) };
}

/** このタブのログインを保存する（null でログアウト）。ほかのタブのログインには触らない。 */
export function writeLogin(portal: Portal, token: string | null, userJson: string | null): void {
  const prevToken = sessionStorage.getItem(tokenKey(portal));
  if (token && userJson) {
    sessionStorage.setItem(tokenKey(portal), token);
    sessionStorage.setItem(userKey(portal), userJson);
    // 次に開くタブ用に、最新のログインとして残す
    localStorage.setItem(tokenKey(portal), token);
    localStorage.setItem(userKey(portal), userJson);
  } else {
    sessionStorage.removeItem(tokenKey(portal));
    sessionStorage.removeItem(userKey(portal));
    // 最新のログインがこのタブのものなら、新しいタブにも引き継がない
    if (prevToken && localStorage.getItem(tokenKey(portal)) === prevToken) {
      localStorage.removeItem(tokenKey(portal));
      localStorage.removeItem(userKey(portal));
    }
  }
}
