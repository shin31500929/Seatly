import { useState, type FormEvent } from 'react';
import { api } from '../../api';

/** 店舗アカウントのログインIDの表示とパスワードの変更。 */
export function AccountCard({ loginId }: { loginId: string | null }) {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/api/admin/account/password', { method: 'PUT', body: { currentPassword: current, newPassword: next } });
      setOpen(false);
      setCurrent('');
      setNext('');
      setDone(true);
    } catch (err) {
      setError((err as Error).message === 'Wrong current password' ? '今のパスワードが違います。' : (err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card">
      <h3>店舗アカウント</h3>
      <p className="muted small">店員画面・管理画面のどちらも、このIDとパスワードでログインします。</p>
      <p>
        ログインID: <strong>{loginId}</strong>
      </p>
      {done ? (
        <p className="ok-line" role="status">
          ✓ パスワードを変更しました。
        </p>
      ) : null}
      {open ? (
        <form className="form" onSubmit={submit}>
          <label>
            今のパスワード
            <input type="password" required autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
          </label>
          <label>
            新しいパスワード（8文字以上）
            <input type="password" required minLength={8} maxLength={72} autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
          </label>
          {error ? (
            <p className="error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="row">
            <button type="button" className="btn grow" onClick={() => setOpen(false)}>
              やめる
            </button>
            <button type="submit" className="btn primary grow" disabled={busy}>
              変更する
            </button>
          </div>
        </form>
      ) : (
        <button
          className="link"
          onClick={() => {
            setOpen(true);
            setDone(false);
          }}
        >
          パスワードを変更
        </button>
      )}
    </section>
  );
}
