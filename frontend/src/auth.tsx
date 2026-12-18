import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, getToken, setToken, setUnauthorizedHandler } from './api';
import type { Portal } from './portal';
import type { Role } from './types';
import { AuthContext, type AuthUser } from './authContext';

const USER_KEY = 'seatly.user';

function loadUser(): AuthUser | null {
  if (!getToken()) return null;
  try {
    const user = JSON.parse(localStorage.getItem(USER_KEY) ?? 'null') as AuthUser | null;
    // 以前の形式（portal なし）の保存内容はログインし直してもらう
    return user?.portal ? user : null;
  } catch {
    return null;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(loadUser);

  const logout = useCallback(() => {
    setToken(null);
    localStorage.removeItem(USER_KEY);
    setUser(null);
  }, []);

  const signIn = useCallback(async (path: string, body: Record<string, string>): Promise<AuthUser> => {
    const res = await api<{ token: string; role: Role; name: string; portal?: Portal; guest?: boolean }>(path, { method: 'POST', body });
    setToken(res.token);
    const next: AuthUser = { name: res.name, role: res.role, portal: res.portal ?? 'user', ...(res.guest ? { guest: true } : {}) };
    localStorage.setItem(USER_KEY, JSON.stringify(next));
    setUser(next);
    return next;
  }, []);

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

  const value = useMemo(
    () => ({ user, login, storeSignup, customerLogin, register, guestLogin, logout }),
    [user, login, storeSignup, customerLogin, register, guestLogin, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
