import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ApiError } from '../api';
import { useAuth } from '../authContext';
import { PORTALS, portalFor, type Portal } from '../portal';
import type { Role } from '../types';

const DEMO_ACCOUNTS: Record<Portal, string> = {
  user: 'user@tullys.local',
  staff: 'staff@tullys.local',
  admin: 'admin@tullys.local',
};

const LEADS: Record<Portal, string> = {
  user: '席の利用を始めるにはログインしてください。',
  staff: '店員用のアカウントでログインしてください。座席モニターと入店QRを使えます。',
  admin: '管理者用のアカウントでログインしてください。店舗・座席・アカウントを管理できます。',
};

/** 利用者・店員・管理者で別々のログイン画面。新規登録は利用者の画面だけ。 */
export function Login({ portal }: { portal: Portal }) {
  const { login, register } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [rightPortal, setRightPortal] = useState<Portal | null>(null);
  const [busy, setBusy] = useState(false);

  const registering = portal === 'user' && mode === 'register';

  async function submit(e: FormEvent, override?: { email: string; password: string }) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setRightPortal(null);
    try {
      if (registering && !override) await register(name.trim(), email, password);
      else await login(override?.email ?? email, override?.password ?? password, portal);
    } catch (err) {
      setError((err as Error).message);
      const role = err instanceof ApiError ? (err.body as { role?: Role } | null)?.role : undefined;
      if (role) setRightPortal(portalFor(role));
    } finally {
      setBusy(false);
    }
  }

  function switchMode() {
    setMode(registering ? 'login' : 'register');
    setError('');
    setRightPortal(null);
  }

  const title = registering ? '新規登録' : PORTALS[portal].title;

  return (
    <div className={`card login login-${portal}`}>
      {portal !== 'user' ? <p className="portal-badge">{portal === 'admin' ? '管理者用' : '店員用'}</p> : null}
      <h2>{title}</h2>
      <p className="muted">{registering ? 'アカウントを作成すると、席の利用とスタンプ集めを始められます。' : LEADS[portal]}</p>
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
        {error ? (
          <p className="error" role="alert">
            {error}
            {rightPortal ? (
              <>
                {' '}
                <Link to={PORTALS[rightPortal].path}>{PORTALS[rightPortal].title}はこちら</Link>
              </>
            ) : null}
          </p>
        ) : null}
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? (registering ? '登録中…' : 'ログイン中…') : registering ? '登録してはじめる' : 'ログイン'}
        </button>
      </form>
      {portal === 'user' ? (
        <p className="switch-mode">
          {registering ? 'アカウントをお持ちの方は' : 'はじめての方は'}
          <button type="button" className="link" onClick={switchMode}>
            {registering ? 'ログイン' : '新規登録'}
          </button>
        </p>
      ) : (
        <p className="muted small">アカウントは管理者が発行します。お持ちでない場合は管理者にお問い合わせください。</p>
      )}
      {import.meta.env.DEV && !registering ? (
        <div className="demo">
          <p className="muted">開発用デモアカウント</p>
          <button
            className="btn"
            disabled={busy}
            onClick={(e) => submit(e, { email: DEMO_ACCOUNTS[portal], password: 'password123' })}
          >
            デモアカウントでログイン
          </button>
        </div>
      ) : null}
      <nav className="portal-links" aria-label="ほかのログイン画面">
        {(Object.keys(PORTALS) as Portal[])
          .filter((p) => p !== portal)
          .map((p) => (
            <Link key={p} to={PORTALS[p].path}>
              {p === 'user' ? '利用者の方はこちら' : PORTALS[p].title}
            </Link>
          ))}
      </nav>
    </div>
  );
}
