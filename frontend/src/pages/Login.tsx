import { useState, type FormEvent } from 'react';
import { useAuth } from '../authContext';

const DEMO_ACCOUNTS = [
  { label: '利用者', email: 'user@tullys.local' },
  { label: '店員', email: 'staff@tullys.local' },
];

export function Login() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent, override?: { email: string; password: string }) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(override?.email ?? email, override?.password ?? password);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <h2>ログイン</h2>
      <p className="muted">席の利用を始めるにはログインしてください。</p>
      <form onSubmit={submit} className="form">
        <label>
          メールアドレス
          <input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </label>
        <label>
          パスワード
          <input
            type="password"
            autoComplete="current-password"
            required
            minLength={8}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </label>
        {error ? <p className="error" role="alert">{error}</p> : null}
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? 'ログイン中…' : 'ログイン'}
        </button>
      </form>
      {import.meta.env.DEV ? (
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
