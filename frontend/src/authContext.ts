import { createContext, useContext } from 'react';
import type { Portal } from './portal';
import type { Role } from './types';

export type AuthUser = { name: string; role: Role };
export type AuthValue = {
  user: AuthUser | null;
  login: (email: string, password: string, portal: Portal) => Promise<AuthUser>;
  register: (name: string, email: string, password: string) => Promise<AuthUser>;
  logout: () => void;
};

export const AuthContext = createContext<AuthValue | null>(null);

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
