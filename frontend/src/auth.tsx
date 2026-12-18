import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { api, getToken, setToken, setUnauthorizedHandler, tokenKey } from './api';
import { portalForPath, type Portal } from './portal';
import type { Role } from './types';
import { AuthContext, type AuthUser } from './authContext';

const PORTAL_LIST: Portal[] = ['user', 'staff', 'admin'];
const userKey = (portal: Portal) => `seatly.user.${portal}`;

// 以前は1つのログインを全画面で共有していた（店員画面と管理画面が上書きし合う）。古い保存内容は使わない
localStorage.removeItem('seatly.token');
localStorage.removeItem('seatly.user');

type Sessions = Record<Portal, AuthUser | null>;

function loadUser(portal: Portal): AuthUser | null {
  if (!getToken(portal)) return null;
  try {
    const user = JSON.parse(localStorage.getItem(userKey(portal)) ?? 'null') as AuthUser | null;
    return user?.portal === portal ? user : null;
  } catch {
    return null;
  }
}

function loadSessions(): Sessions {
  return { user: loadUser('user'), staff: loadUser('staff'), admin: loadUser('admin') };
}

/**
 * ログイン状態は画面ごとに持つ。今のURLの画面（お客さま・店員画面・管理画面）のログインを user として返すので、
 * 別のタブで店員画面と管理画面に同時にログインしていても、それぞれそのまま使える。
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const portal = portalForPath(useLocation().pathname);
  const [sessions, setSessions] = useState<Sessions>(loadSessions);

  // ほかのタブでのログイン・ログアウトを反映する
  useEffect(() => {
    function onStorage(e: StorageEvent) {
      if (e.key === null || PORTAL_LIST.some((p) => e.key === tokenKey(p) || e.key === userKey(p))) setSessions(loadSessions());
    }
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  const save = useCallback((slot: Portal, user: AuthUser | null, token: string | null) => {
    setToken(slot, token);
    if (user) localStorage.setItem(userKey(slot), JSON.stringify(user));
    else localStorage.removeItem(userKey(slot));
    setSessions((prev) => ({ ...prev, [slot]: user }));
  }, []);

  /** 今の画面のログインだけを終了する（ほかの画面のログインはそのまま）。 */
  const logout = useCallback(() => save(portal, null, null), [save, portal]);

  const signIn = useCallback(
    async (path: string, body: Record<string, string>): Promise<AuthUser> => {
      const res = await api<{ token: string; role: Role; name: string; portal?: Portal; guest?: boolean }>(path, { method: 'POST', body });
      const slot = res.portal ?? 'user';
      const next: AuthUser = { name: res.name, role: res.role, portal: slot, ...(res.guest ? { guest: true } : {}) };
      save(slot, next, res.token);
      return next;
    },
    [save],
  );

  const login = useCallback(
    (loginId: string, password: string, portal: Exclude<Portal, 'user'>) => signIn('/api/auth/login', { loginId, password, portal }),
    [signIn],
  );
  const storeSignup = useCallback(
    (storeName: string, loginId: string, password: string) => signIn('/api/auth/store-signup', { storeName, loginId, password }),
    [signIn],
  );
  const customerLogin = useCallback(
    (name: string, birthDate: string) => signIn('/api/auth/customer-login', { name, birthDate }),
    [signIn],
  );
  const register = useCallback(
    (name: string, birthDate: string) => signIn('/api/auth/register', { name, birthDate }),
    [signIn],
  );

  const guestLogin = useCallback(() => signIn('/api/auth/guest', {}), [signIn]);

  useEffect(() => {
    setUnauthorizedHandler(logout);
    return () => setUnauthorizedHandler(null);
  }, [logout]);

  const user = sessions[portal];
  const value = useMemo(
    () => ({ user, login, storeSignup, customerLogin, register, guestLogin, logout }),
    [user, login, storeSignup, customerLogin, register, guestLogin, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
