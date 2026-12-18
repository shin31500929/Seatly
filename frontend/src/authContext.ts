import { createContext, useContext } from 'react';
import type { Portal } from './portal';
import type { Role } from './types';

/** guest: 登録せずに使っているお客さま（スタンプは付かない） */
export type AuthUser = { name: string; role: Role; guest?: boolean };
export type AuthValue = {
  user: AuthUser | null;
  /** 店員・管理者（メールアドレス＋パスワード） */
  login: (email: string, password: string, portal: Portal) => Promise<AuthUser>;
  /** お客さま（フルネーム＋生年月日） */
  customerLogin: (name: string, birthDate: string) => Promise<AuthUser>;
  register: (name: string, birthDate: string) => Promise<AuthUser>;
  /** 登録せずにゲストとして使う */
  guestLogin: () => Promise<AuthUser>;
  logout: () => void;
};

export const AuthContext = createContext<AuthValue | null>(null);

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
