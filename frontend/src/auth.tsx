import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { api, setUnauthorizedHandler } from './api';
import { readLogin, writeLogin } from './loginStore';
import { portalForPath, type Portal } from './portal';
import type { Role } from './types';
import { AuthContext, type AuthUser } from './authContext';

type Sessions = Record<Portal, AuthUser | null>;

function loadUser(portal: Portal): AuthUser | null {
  const { token, userJson } = readLogin(portal);
  if (!token) return null;
  try {
    const user = JSON.parse(userJson ?? 'null') as AuthUser | null;
    return user?.portal === portal ? user : null;
  } catch {
    return null;
  }
}

function loadSessions(): Sessions {
  return { user: loadUser('user'), staff: loadUser('staff'), admin: loadUser('admin') };
}

/**
 * ログイン状態は画面ごと・タブごとに持つ。今のURLの画面（お客さま・店員画面・管理画面）のログインを user として返す。
 * 別のタブであとから（同じ画面・別のアカウントでも）ログインしても、このタブのログインはそのまま使える。
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const portal = portalForPath(useLocation().pathname);
  const [sessions, setSessions] = useState<Sessions>(loadSessions);

  const save = useCallback((slot: Portal, user: AuthUser | null, token: string | null) => {
    writeLogin(slot, token, user ? JSON.stringify(user) : null);
    setSessions((prev) => ({ ...prev, [slot]: user }));
  }, []);

  /** このタブの今の画面のログインだけを終了する（ほかの画面・ほかのタブのログインはそのまま）。 */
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
