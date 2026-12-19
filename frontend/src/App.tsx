import { NavLink, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from './authContext';
import { History } from './pages/History';
import { Home } from './pages/Home';
import { Login } from './pages/Login';
import { GuestStamps, Stamps } from './pages/Stamps';
import { Staff } from './pages/staff/Staff';
import { Admin } from './pages/admin/Admin';
import { PORTALS, portalForPath, type Portal } from './portal';
import { forgetPushOnLogout } from './push';

type FromState = { from?: string } | null;

/** ログイン済みでログイン画面を開いたとき・ログイン直後の行き先。 */
function AfterLogin({ portal }: { portal: Portal }) {
  const from = (useLocation().state as FromState)?.from;
  return <Navigate to={from && portalForPath(from) === portal ? from : PORTALS[portal].home} replace />;
}

/** 未ログインで画面を開いたら、その画面に合ったログインページへ。 */
function ToLogin() {
  const { pathname, search } = useLocation();
  return <Navigate to={PORTALS[portalForPath(pathname)].path} state={{ from: pathname + search }} replace />;
}

/**
 * お客さま・店員画面・管理画面は完全に分かれていて、開けるのはログインした画面だけ。
 * 店舗アカウントは同じID・パスワードで店員画面にも管理画面にも入れるが、店員画面でログインしていても
 * 管理画面を開くにはもう一度ログインが要る（店頭の端末から設定を変えられないように）。
 */
function App() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();

  function signOut() {
    if (
      user?.guest &&
      !window.confirm('ゲストの利用を終了しますか？\n終了すると、この画面には戻れません（利用中の席は時間が来ると自動で解放されます）。')
    )
      return;
    const next = user ? PORTALS[user.portal].path : PORTALS.user.path;
    // ログアウトしたあと、この端末にその人の通知が届かないようにする
    if (user?.portal === 'user') forgetPushOnLogout();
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

  const area = user.portal;
  const toHome = <Navigate to={PORTALS[area].home} replace />;

  return (
    <main>
      <header className="app-header">
        <h1>
          Seatly
          {area !== 'user' ? <span className="role-tag">{area === 'admin' ? '管理' : '店員'}</span> : null}
          {area !== 'user' ? <span className="store-name">{user.name}</span> : null}
          {user.guest ? <span className="role-tag guest">ゲスト</span> : null}
        </h1>
        <button className="link" onClick={signOut}>
          {user.guest ? 'ゲスト利用を終了' : 'ログアウト'}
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
        <Route path={PORTALS.user.path} element={area === 'user' ? <AfterLogin portal={area} /> : toHome} />
        <Route path={PORTALS.staff.path} element={area === 'staff' ? <AfterLogin portal={area} /> : <Login portal="staff" />} />
        <Route path={PORTALS.admin.path} element={area === 'admin' ? <AfterLogin portal={area} /> : <Login portal="admin" />} />
        <Route path="/" element={area === 'user' ? <Home /> : toHome} />
        <Route path="/stamps" element={area === 'user' ? user.guest ? <GuestStamps /> : <Stamps /> : toHome} />
        <Route path="/collection" element={<Navigate to="/stamps" replace />} />
        <Route path="/history" element={area === 'user' ? <History /> : toHome} />
        <Route path="/staff/*" element={area === 'staff' ? <Staff /> : toHome} />
        <Route path="/admin/*" element={area === 'admin' ? <Admin /> : toHome} />
        <Route path="*" element={toHome} />
      </Routes>
    </main>
  );
}

export default App;
