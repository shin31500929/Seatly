import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api } from '../../api';
import { formatDate } from '../../format';
import type { AdminUser, Role, Store } from '../../types';
import { ROLE_LABEL } from '../../types';

const ROLES = Object.keys(ROLE_LABEL) as Role[];

type Filter = Role | 'ALL';

/** 店員・管理者アカウントの作成と、権限・担当店舗・パスワードの変更。 */
export function AdminAccounts() {
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('ALL');
  const [loaded, setLoaded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [resetFor, setResetFor] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [stores, setStores] = useState<Store[]>([]);

  useEffect(() => {
    api<Store[]>('/api/stores')
      .then(setStores)
      .catch((err: Error) => setError(err.message));
  }, []);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    if (query.trim()) params.set('q', query.trim());
    if (filter !== 'ALL') params.set('role', filter);
    setUsers(await api<AdminUser[]>(`/api/admin/users?${params}`));
    setLoaded(true);
  }, [query, filter]);

  useEffect(() => {
    // Debounce typing in the search box.
    const id = setTimeout(() => load().catch((err: Error) => setError(err.message)), 250);
    return () => clearTimeout(id);
  }, [load]);

  async function run(action: () => Promise<string>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      setNotice(await action());
      await load();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function changeRole(user: AdminUser, role: Role) {
    void run(async () => {
      await api(`/api/admin/users/${user.id}`, { method: 'PATCH', body: { role } });
      return `${user.name} さんの権限を「${ROLE_LABEL[role]}」に変更しました。`;
    });
  }

  function changeStore(user: AdminUser, storeId: string) {
    void run(async () => {
      await api(`/api/admin/users/${user.id}`, { method: 'PATCH', body: { storeId: storeId || null } });
      const name = stores.find((s) => s.id === storeId)?.name;
      return name ? `${user.name} さんの担当店舗を「${name}」にしました。` : `${user.name} さんの担当店舗を未設定にしました。`;
    });
  }

  return (
    <>
      {error ? (
        <p className="banner error" role="alert">
          {error} <button className="link" onClick={() => setError('')}>閉じる</button>
        </p>
      ) : null}
      {notice ? (
        <p className="banner" role="status">
          {notice}
        </p>
      ) : null}

      {adding ? (
        <NewAccountForm
          busy={busy}
          stores={stores}
          onCancel={() => setAdding(false)}
          onSubmit={(body) =>
            run(async () => {
              await api('/api/admin/users', { method: 'POST', body });
              setAdding(false);
              return `${ROLE_LABEL[body.role]}アカウント「${body.name}」を作成しました。メールアドレスとパスワードをご本人に伝えてください。`;
            })
          }
        />
      ) : null}

      <section className="card">
        <div className="row between">
          <h2>アカウント</h2>
          {!adding ? (
            <button className="btn primary" onClick={() => setAdding(true)}>
              ＋ アカウントを作成
            </button>
          ) : null}
        </div>
        <p className="muted small">
          お客さまはログイン画面から自分で登録します。店員・管理者のアカウントはここで作成するか、登録済みのアカウントの権限を変更してください。店員には担当店舗を設定してください。店員画面には担当店舗の座席だけが表示されます。
        </p>
        <div className="row search-row">
          <input type="search" placeholder="名前・メールで検索" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="検索" />
          <select value={filter} onChange={(e) => setFilter(e.target.value as Filter)} aria-label="権限で絞り込み">
            <option value="ALL">すべて</option>
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ROLE_LABEL[r]}
              </option>
            ))}
          </select>
        </div>

        {!loaded ? (
          <p className="muted">読み込み中…</p>
        ) : users.length === 0 ? (
          <p className="muted">該当するアカウントはありません。</p>
        ) : (
          <ul className="list accounts">
            {users.map((u) => (
              <li key={u.id}>
                <div className="grow">
                  <strong>{u.name}</strong>
                  <div className="muted small">{u.email ?? (u.birthDate ? `生年月日 ${u.birthDate.replaceAll('-', '/')}` : '')}</div>
                  <div className="muted small">登録 {formatDate(u.createdAt)}</div>
                  {u.role === 'STAFF' ? (
                    <label className="store-assign small">
                      担当店舗
                      <select value={u.store?.id ?? ''} disabled={busy} onChange={(e) => changeStore(u, e.target.value)} aria-label={`${u.name} の担当店舗`}>
                        <option value="">未設定</option>
                        {stores.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name}
                          </option>
                        ))}
                      </select>
                      {!u.store ? <span className="error">未設定のままだと店員画面を使えません</span> : null}
                    </label>
                  ) : null}
                  {!u.email ? null : resetFor === u.id ? (
                    <PasswordReset
                      busy={busy}
                      onCancel={() => setResetFor(null)}
                      onSubmit={(password) =>
                        run(async () => {
                          await api(`/api/admin/users/${u.id}`, { method: 'PATCH', body: { password } });
                          setResetFor(null);
                          return `${u.name} さんのパスワードを変更しました。`;
                        })
                      }
                    />
                  ) : (
                    <button className="link small" onClick={() => setResetFor(u.id)}>
                      パスワードを再設定
                    </button>
                  )}
                </div>
                <select
                  className={`role-select role-${u.role.toLowerCase()}`}
                  value={u.role}
                  disabled={busy || !u.email}
                  title={!u.email ? 'お客さまのアカウント（メールアドレスなし）は店員・管理者にできません' : undefined}
                  onChange={(e) => changeRole(u, e.target.value as Role)}
                  aria-label={`${u.name} の権限`}
                >
                  {ROLES.map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABEL[r]}
                    </option>
                  ))}
                </select>
              </li>
            ))}
          </ul>
        )}
        {users.length === 100 ? <p className="muted small">最初の100件を表示しています。検索で絞り込んでください。</p> : null}
      </section>
    </>
  );
}

type NewAccount = { name: string; email: string; password: string; role: Role; storeId?: string | null };

function NewAccountForm({
  busy,
  stores,
  onSubmit,
  onCancel,
}: {
  busy: boolean;
  stores: Store[];
  onSubmit: (body: NewAccount) => void;
  onCancel: () => void;
}) {
  const [form, setForm] = useState<NewAccount>({ name: '', email: '', password: '', role: 'STAFF', storeId: '' });

  function submit(e: FormEvent) {
    e.preventDefault();
    onSubmit({ ...form, name: form.name.trim(), email: form.email.trim(), storeId: form.role === 'STAFF' ? form.storeId || null : null });
  }

  return (
    <form className="card form" onSubmit={submit}>
      <h2>アカウントを作成</h2>
      <label>
        名前
        <input required maxLength={40} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
      </label>
      <label>
        メールアドレス
        <input type="email" required autoComplete="off" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
      </label>
      <label>
        初期パスワード（8文字以上）
        <input
          type="text"
          required
          minLength={8}
          maxLength={72}
          autoComplete="new-password"
          value={form.password}
          onChange={(e) => setForm({ ...form, password: e.target.value })}
        />
      </label>
      <label>
        権限
        <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
          {ROLES.map((r) => (
            <option key={r} value={r}>
              {ROLE_LABEL[r]}
            </option>
          ))}
        </select>
      </label>
      {form.role === 'STAFF' ? (
        <label>
          担当店舗
          <select required value={form.storeId ?? ''} onChange={(e) => setForm({ ...form, storeId: e.target.value })}>
            <option value="" disabled>
              店舗を選んでください
            </option>
            {stores.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <div className="row">
        <button type="button" className="btn grow" onClick={onCancel}>
          やめる
        </button>
        <button type="submit" className="btn primary grow" disabled={busy}>
          作成する
        </button>
      </div>
    </form>
  );
}

function PasswordReset({ busy, onSubmit, onCancel }: { busy: boolean; onSubmit: (password: string) => void; onCancel: () => void }) {
  const [password, setPassword] = useState('');
  return (
    <form
      className="row inline-form"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(password);
      }}
    >
      <input
        type="text"
        required
        minLength={8}
        maxLength={72}
        autoComplete="new-password"
        placeholder="新しいパスワード（8文字以上）"
        aria-label="新しいパスワード"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoFocus
      />
      <button className="btn primary" type="submit" disabled={busy}>
        変更
      </button>
      <button className="btn" type="button" onClick={onCancel}>
        やめる
      </button>
    </form>
  );
}
