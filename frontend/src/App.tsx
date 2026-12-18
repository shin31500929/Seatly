import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './authContext';
import { History } from './pages/History';
import { Home } from './pages/Home';
import { Login } from './pages/Login';
import { Stamps } from './pages/Stamps';
import { Staff } from './pages/staff/Staff';
import { Admin } from './pages/admin/Admin';
import { PORTALS, homeFor, portalFor, portalForPath } from './portal';
import type { Role } from './types';

type FromState = { from?: string } | null;

/** その役割で開いてよい画面か。利用者・店員・管理者の画面は完全に分かれていて、それぞれ自分の画面だけを開ける。 */
function canOpen(role: Role, path: string): boolean {
  return portalForPath(path) === portalFor(role);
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

  const area = portalFor(user.role);
  const toHome = <Navigate to={homeFor(user.role)} replace />;

  return (
    <main>
      <header className="app-header">
        <h1>Seatly{area !== 'user' ? <span className="role-tag">{area === 'admin' ? '管理者' : '店員'}</span> : null}</h1>
        <button className="link" onClick={signOut}>
          ログアウト
        </button>
      </header>
      {area === 'user' ? (
        <nav className="tabs">
          <NavLink to="/" end>
            座席
          </NavLink>
          <NavLink to="/stamps">スタンプ</NavLink>
          <NavLink to="/history">履歴</NavLink>
        </nav>
      ) : null}
      <Routes>
        <Route path={PORTALS.user.path} element={<AfterLogin role={user.role} />} />
        <Route path={PORTALS.staff.path} element={<AfterLogin role={user.role} />} />
        <Route path={PORTALS.admin.path} element={<AfterLogin role={user.role} />} />
        <Route path="/" element={area === 'user' ? <Home /> : toHome} />
        <Route path="/stamps" element={area === 'user' ? <Stamps /> : toHome} />
        <Route path="/collection" element={<Navigate to="/stamps" replace />} />
        <Route path="/history" element={area === 'user' ? <History /> : toHome} />
        <Route path="/staff/entry-settings" element={<Navigate to={area === 'admin' ? '/admin/entry-settings' : homeFor(user.role)} replace />} />
        <Route path="/staff/*" element={area === 'staff' ? <Staff /> : toHome} />
        <Route path="/admin/*" element={area === 'admin' ? <Admin /> : toHome} />
        <Route path="*" element={toHome} />
      </Routes>
    </main>
  );
}

export default App;
