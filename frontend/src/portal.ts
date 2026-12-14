import type { Role } from './types';

/** ログイン画面の種類。利用者・店員・管理者で別々のページを用意している。 */
export type Portal = 'user' | 'staff' | 'admin';

export const PORTALS: Record<Portal, { path: string; title: string; home: string }> = {
  user: { path: '/login', title: 'ログイン', home: '/' },
  staff: { path: '/staff/login', title: '店員ログイン', home: '/staff' },
  admin: { path: '/admin/login', title: '管理者ログイン', home: '/admin' },
};

/** ログイン後に最初に開く画面。 */
export function homeFor(role: Role): string {
  if (role === 'ADMIN') return PORTALS.admin.home;
  if (role === 'STAFF') return PORTALS.staff.home;
  return PORTALS.user.home;
}

/** その役割のアカウントが使うべきログイン画面。 */
export function portalFor(role: Role): Portal {
  if (role === 'ADMIN') return 'admin';
  if (role === 'STAFF') return 'staff';
  return 'user';
}

/** 未ログインでアクセスされたパスから、案内するログイン画面を決める。 */
export function portalForPath(pathname: string): Portal {
  if (pathname === '/admin' || pathname.startsWith('/admin/')) return 'admin';
  if (pathname === '/staff' || pathname.startsWith('/staff/')) return 'staff';
  return 'user';
}
