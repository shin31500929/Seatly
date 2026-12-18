import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './authContext';
import { History } from './pages/History';
import { Home } from './pages/Home';
import { Login } from './pages/Login';
import { GuestStamps, Stamps } from './pages/Stamps';
import { Staff } from './pages/staff/Staff';
import { Admin } from './pages/admin/Admin';
import { PORTALS, homeFor, portalFor, portalForPath } from './portal';
import type { Role } from './types';

type FromState = { from?: string } | null;

/** その役割で開いてよい画面か。利用者・店員・管理者で画面を分けている（管理者は店員画面も使える）。 */
function canOpen(role: Role, path: string): boolean {
  const area = portalForPath(path);
  if (area === 'admin') return role === 'ADMIN';
  if (area === 'staff') return role === 'STAFF' || role === 'ADMIN';
  return role === 'USER';
}

/** ログイン済みでログイン画面を開いたとき・ログイン直後の行き先。 */
function AfterLogin({ role }: { role: Role }) {
  const from = (useLocation().state as FromState)?.from;
  return <Navigate to={from && canOpen(role, from) ? from : homeFor(role)} replace />;
}

/** 未ログインで画面を開いたら、その画面に合ったログインページへ。 */
function ToLogin() {
  const { pathname, search } = useLocation();
  return <Navigate to={PORTALS[portalForPath(pathname)].path} state={{ from: pathname + search }} replace />;
}

function App() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  function signOut() {
    if (
      user?.guest &&
      !window.confirm('ゲストの利用を終了しますか？\n終了すると、この画面には戻れません（利用中の席は時間が来ると自動で解放されます）。')
    )
      return;
    const next = user ? PORTALS[portalFor(user.role)].path : PORTALS.user.path;
    logout();
    navigate(next, { replace: true });
  }

  if (!user) {
    return (
      <main>
        <header className="app-header">
          <h1>Seatly</h1>
        </header>
        <Routes>
          <Route path={PORTALS.user.path} element={<Login portal="user" />} />
          <Route path={PORTALS.staff.path} element={<Login portal="staff" />} />
          <Route path={PORTALS.admin.path} element={<Login portal="admin" />} />
          <Route path="*" element={<ToLogin />} />
        </Routes>
      </main>
    );
  }

  const isStaff = user.role === 'STAFF' || user.role === 'ADMIN';
  const toHome = <Navigate to={homeFor(user.role)} replace />;

  return (
    <main>
      <header className="app-header">
        <h1>
          Seatly
          {isStaff ? <span className="role-tag">{user.role === 'ADMIN' ? '管理者' : '店員'}</span> : null}
          {user.guest ? <span className="role-tag guest">ゲスト</span> : null}
        </h1>
        <button className="link" onClick={signOut}>
          {user.guest ? 'ゲスト利用を終了' : 'ログアウト'}
        </button>
      </header>
      <nav className="tabs">
        {isStaff ? (
          <>
            <NavLink to="/staff">店員</NavLink>
            {user.role === 'ADMIN' ? <NavLink to="/admin">管理</NavLink> : null}
          </>
        ) : (
          <>
            <NavLink to="/" end>
              座席
            </NavLink>
            <NavLink to="/stamps">スタンプ</NavLink>
            <NavLink to="/history">履歴</NavLink>
          </>
        )}
      </nav>
      <Routes>
        <Route path={PORTALS.user.path} element={<AfterLogin role={user.role} />} />
        <Route path={PORTALS.staff.path} element={<AfterLogin role={user.role} />} />
        <Route path={PORTALS.admin.path} element={<AfterLogin role={user.role} />} />
        <Route path="/" element={isStaff ? toHome : <Home />} />
        <Route path="/stamps" element={isStaff ? toHome : user.guest ? <GuestStamps /> : <Stamps />} />
        <Route path="/collection" element={<Navigate to="/stamps" replace />} />
        <Route path="/history" element={isStaff ? toHome : <History />} />
        <Route path="/staff/*" element={isStaff ? <Staff /> : toHome} />
        <Route path="/admin/*" element={user.role === 'ADMIN' ? <Admin /> : toHome} />
        <Route path="*" element={toHome} />
      </Routes>
    </main>
  );
}

export default App;
