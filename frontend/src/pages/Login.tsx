import { useState, type FormEvent } from 'react';
import { useAuth } from '../authContext';

const DEMO_ACCOUNTS = [
  { label: '利用者', email: 'user@tullys.local' },
  { label: '店員', email: 'staff@tullys.local' },
  { label: '管理者', email: 'admin@tullys.local' },
];

export function Login() {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent, override?: { email: string; password: string }) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (mode === 'register' && !override) await register(name.trim(), email, password);
      else await login(override?.email ?? email, override?.password ?? password);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const registering = mode === 'register';
  function switchMode() {
    setMode(registering ? 'login' : 'register');
    setError('');
  }

  return (
    <div className="card">
      <h2>{registering ? '新規登録' : 'ログイン'}</h2>
      <p className="muted">
        {registering ? 'アカウントを作成すると、席の利用とスタンプ集めを始められます。' : '席の利用を始めるにはログインしてください。'}
      </p>
      <form onSubmit={submit} className="form">
        {registering ? (
          <label>
            お名前（ニックネーム可）
            <input autoComplete="nickname" required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
        ) : null}
        <label>
          メールアドレス
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          パスワード
          <input
            type="password"
            autoComplete={registering ? 'new-password' : 'current-password'}
            required
            minLength={8}
            maxLength={72}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {registering ? <p className="muted small">パスワードは8文字以上で設定してください。</p> : null}
        {error ? <p className="error" role="alert">{error}</p> : null}
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? (registering ? '登録中…' : 'ログイン中…') : registering ? '登録してはじめる' : 'ログイン'}
        </button>
      </form>
      <p className="switch-mode">
        {registering ? 'アカウントをお持ちの方は' : 'はじめての方は'}
        <button type="button" className="link" onClick={switchMode}>
          {registering ? 'ログイン' : '新規登録'}
        </button>
      </p>
      {import.meta.env.DEV && !registering ? (
        <div className="demo">
          <p className="muted">開発用デモアカウント</p>
          <div className="row">
            {DEMO_ACCOUNTS.map((a) => (
              <button
                key={a.email}
                className="btn"
                disabled={busy}
                onClick={(e) => submit(e, { email: a.email, password: 'password123' })}
              >
                {a.label}でログイン
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
