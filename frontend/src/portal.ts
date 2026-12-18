/** ログイン画面の種類。お客さま・店員画面・管理画面で別々のページを用意している。 */
export type Portal = 'user' | 'staff' | 'admin';

export const PORTALS: Record<Portal, { path: string; title: string; home: string }> = {
  user: { path: '/login', title: 'ログイン', home: '/' },
  staff: { path: '/staff/login', title: '店員ログイン', home: '/staff' },
  admin: { path: '/admin/login', title: '管理者ログイン', home: '/admin' },
};

/** 未ログインでアクセスされたパスから、案内するログイン画面を決める。 */
export function portalForPath(pathname: string): Portal {
  if (pathname === '/admin' || pathname.startsWith('/admin/')) return 'admin';
  if (pathname === '/staff' || pathname.startsWith('/staff/')) return 'staff';
  return 'user';
}
