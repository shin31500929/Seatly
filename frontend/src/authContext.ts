import { createContext, useContext } from 'react';
import type { Portal } from './portal';
import type { Role } from './types';

/**
 * portal はログインした画面。店舗アカウントは店員画面・管理画面のどちらにも入れるが、開けるのはログインした画面だけ。
 * guest: 登録せずに使っているお客さま（スタンプは付かない）
 */
export type AuthUser = { name: string; role: Role; portal: Portal; guest?: boolean };
export type AuthValue = {
  user: AuthUser | null;
  /** 店舗アカウント（ID＋パスワード）で店員画面または管理画面へ */
  login: (loginId: string, password: string, portal: Exclude<Portal, 'user'>) => Promise<AuthUser>;
  /** 店舗アカウントの新規作成（店舗も同時に作成）。管理画面にログインした状態になる */
  storeSignup: (storeName: string, loginId: string, password: string) => Promise<AuthUser>;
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
