import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, getToken, setToken, setUnauthorizedHandler } from './api';
import type { Portal } from './portal';
import type { Role } from './types';
import { AuthContext, type AuthUser } from './authContext';

const USER_KEY = 'seatly.user';

function loadUser(): AuthUser | null {
  if (!getToken()) return null;
  try {
    return JSON.parse(localStorage.getItem(USER_KEY) ?? 'null') as AuthUser | null;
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
    const res = await api<{ token: string; role: Role; name: string; guest?: boolean }>(path, { method: 'POST', body });
    setToken(res.token);
    const next: AuthUser = res.guest ? { name: res.name, role: res.role, guest: true } : { name: res.name, role: res.role };
    localStorage.setItem(USER_KEY, JSON.stringify(next));
    setUser(next);
    return next;
  }, []);

  const login = useCallback(
    (email: string, password: string, portal: Portal) => signIn('/api/auth/login', { email, password, portal }),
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
    () => ({ user, login, customerLogin, register, guestLogin, logout }),
    [user, login, customerLogin, register, guestLogin, logout],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
