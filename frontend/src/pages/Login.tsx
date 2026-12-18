import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../authContext';
import { PORTALS, type Portal } from '../portal';

/** 開発用のデモ店舗アカウント（seed が作成）。店員画面・管理画面のどちらにも入れる */
const DEMO_STORE = { loginId: 'shibuya', password: 'password123' };
/** 開発用のデモ利用者（seed が作成） */
const DEMO_CUSTOMER = { name: '山田 花子', birthDate: '1990-01-01' };

const LEADS: Record<Portal, string> = {
  user: 'お名前（フルネーム）と生年月日でログインしてください。',
  staff: '店舗アカウントのIDとパスワードでログインしてください。座席モニターで席の利用状況を確認・解放できます。',
  admin: '店舗アカウントのIDとパスワードでログインしてください。座席モニター・座席・席QR・入店設定・Wi-Fiを管理できます。',
};

/**
 * お客さま・店員画面・管理画面で別々のログイン画面。店員画面と管理画面は同じ店舗アカウントで入る。
 * 新規登録はお客さまの画面（お客さま）と管理画面（店舗アカウント＋店舗）だけ。
 */
export function Login({ portal }: { portal: Portal }) {
  const { login, storeSignup, customerLogin, register, guestLogin } = useAuth();
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [storeName, setStoreName] = useState('');
  const [loginId, setLoginId] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const canRegister = portal !== 'staff';
  const registering = canRegister && mode === 'register';

  async function submit(e: FormEvent, demo = false) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      if (portal === 'user') {
        const who = demo ? DEMO_CUSTOMER : { name, birthDate };
        if (registering && !demo) await register(who.name.trim(), who.birthDate);
        else await customerLogin(who.name.trim(), who.birthDate);
      } else if (demo) await login(DEMO_STORE.loginId, DEMO_STORE.password, portal);
      else if (registering) await storeSignup(storeName.trim(), loginId.trim(), password);
      else await login(loginId.trim(), password, portal);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function startAsGuest() {
    setBusy(true);
    setError('');
    try {
      await guestLogin();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function switchMode() {
    setMode(registering ? 'login' : 'register');
    setError('');
  }

  const title = registering ? (portal === 'admin' ? '店舗アカウントを作成' : '新規登録') : PORTALS[portal].title;
  const lead = !registering
    ? LEADS[portal]
    : portal === 'admin'
      ? '店舗名とログインID・パスワードを決めると、店舗と店舗アカウントが作られます。同じIDとパスワードで店員画面にも入れます。'
      : 'お名前（フルネーム）と生年月日を登録すると、席の利用とスタンプ集めを始められます。';

  return (
    <div className={`card login login-${portal}`}>
      {portal !== 'user' ? <p className="portal-badge">{portal === 'admin' ? '管理画面' : '店員画面'}</p> : null}
      <h2>{title}</h2>
      <p className="muted">{lead}</p>
      <form onSubmit={submit} className="form">
        {portal === 'user' ? (
          <>
            <label>
              お名前（フルネーム）
              <input
                autoComplete="name"
                required
                maxLength={40}
                placeholder="例: 山田 花子"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              生年月日
              <input
                type="date"
                autoComplete="bday"
                required
                min="1900-01-01"
                max={new Date().toISOString().slice(0, 10)}
                value={birthDate}
                onChange={(e) => setBirthDate(e.target.value)}
              />
            </label>
            {registering ? <p className="muted small">次回からも同じお名前と生年月日でログインします。</p> : null}
          </>
        ) : (
          <>
            {registering ? (
              <label>
                店舗名
                <input required maxLength={40} placeholder="例: タリーズ新宿店" value={storeName} onChange={(e) => setStoreName(e.target.value)} />
              </label>
            ) : null}
            <label>
              ログインID
              <input
                autoComplete="username"
                autoCapitalize="none"
                required
                minLength={registering ? 3 : 1}
                maxLength={32}
                pattern={registering ? '[A-Za-z0-9._\\-]{3,32}' : undefined}
                title={registering ? '半角英数字と . _ - で3〜32文字' : undefined}
                placeholder={registering ? '例: shinjuku（半角英数字）' : undefined}
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
              />
            </label>
            <label>
              パスワード{registering ? '（8文字以上）' : ''}
              <input
                type="password"
                autoComplete={registering ? 'new-password' : 'current-password'}
                required
                minLength={registering ? 8 : 1}
                maxLength={72}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
          </>
        )}
        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}
        <button className="btn primary" type="submit" disabled={busy}>
          {busy ? (registering ? '登録中…' : 'ログイン中…') : registering ? (portal === 'admin' ? '作成してはじめる' : '登録してはじめる') : 'ログイン'}
        </button>
      </form>
      {canRegister ? (
        <p className="switch-mode">
          {registering ? 'アカウントをお持ちの方は' : portal === 'admin' ? '新しく店舗を登録する方は' : 'はじめての方は'}
          <button type="button" className="link" onClick={switchMode}>
            {registering ? 'ログイン' : portal === 'admin' ? '店舗アカウントを作成' : '新規登録'}
          </button>
        </p>
      ) : (
        <p className="muted small">管理画面と同じ店舗アカウントでログインします。店舗アカウントは管理画面のログインページから作成できます。</p>
      )}
      {portal === 'user' && !registering ? (
        <div className="guest-entry">
          <p className="muted small">登録せずに席だけ使うこともできます（スタンプは付きません）。</p>
          <button type="button" className="btn" disabled={busy} onClick={startAsGuest}>
            ゲストとして利用する
          </button>
        </div>
      ) : null}
      {import.meta.env.DEV && !registering ? (
        <div className="demo">
          <p className="muted">開発用デモアカウント</p>
          <button
            className="btn"
            disabled={busy}
            onClick={(e) => submit(e, true)}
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
