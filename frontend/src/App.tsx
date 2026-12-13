import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './authContext';
import { History } from './pages/History';
import { Home } from './pages/Home';
import { Login } from './pages/Login';
import { Stamps } from './pages/Stamps';
import { Staff } from './pages/staff/Staff';
import { Admin } from './pages/admin/Admin';

function App() {
  const { user, logout } = useAuth();

  return (
    <main>
      <header className="app-header">
        <h1>タリーズ座席管理</h1>
        {user ? (
          <button className="link" onClick={logout}>
            ログアウト
          </button>
        ) : null}
      </header>
      {user ? (
        <>
          <nav className="tabs">
            <NavLink to="/" end>
              座席
            </NavLink>
            <NavLink to="/stamps">スタンプ</NavLink>
            <NavLink to="/history">履歴</NavLink>
            {user.role !== 'USER' ? <NavLink to="/staff">店員</NavLink> : null}
            {user.role === 'ADMIN' ? <NavLink to="/admin">管理</NavLink> : null}
          </nav>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/stamps" element={<Stamps />} />
            <Route path="/collection" element={<Navigate to="/stamps" replace />} />
            <Route path="/history" element={<History />} />
            <Route path="/staff/*" element={user.role !== 'USER' ? <Staff /> : <Navigate to="/" replace />} />
            <Route path="/admin/*" element={user.role === 'ADMIN' ? <Admin /> : <Navigate to="/" replace />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </>
      ) : (
        <Login />
      )}
    </main>
  );
}

export default App;
