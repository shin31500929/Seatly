import { NavLink, Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './authContext';
import { History } from './pages/History';
import { Home } from './pages/Home';
import { Login } from './pages/Login';
import { Stamps } from './pages/Stamps';
import { Staff } from './pages/staff/Staff';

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
          </nav>
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/stamps" element={<Stamps />} />
            <Route path="/collection" element={<Navigate to="/stamps" replace />} />
            <Route path="/history" element={<History />} />
            <Route path="/staff/*" element={user.role !== 'USER' ? <Staff /> : <Navigate to="/" replace />} />
            <Route path="/admin" element={<Placeholder title="管理者コンソール" />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </>
      ) : (
        <Login />
      )}
    </main>
  );
}

function Placeholder({ title }: { title: string }) {
  return (
    <div className="card">
      <h2>{title}</h2>
      <p className="muted">準備中です。</p>
    </div>
  );
}

export default App;
