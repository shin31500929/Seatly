import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { splitAddresses, type WifiList, type WifiNetwork } from './wifi';

type Draft = { id: string | null; name: string; addresses: string };

/**
 * 店舗Wi-Fiの登録。Wi-Fiごとに名前（SSIDなど）と、その回線の接続元IPアドレスを登録し、
 * どの店舗で使うかは店員画面の「入店設定」で選ぶ。
 */
export function AdminWifi() {
  const [list, setList] = useState<WifiList | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setList(await api<WifiList>('/api/admin/wifi'));
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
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

  function save(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const body = { name: draft.name.trim(), addresses: splitAddresses(draft.addresses) };
    void run(async () => {
      if (draft.id) await api(`/api/admin/wifi/${draft.id}`, { method: 'PATCH', body });
      else await api('/api/admin/wifi', { method: 'POST', body });
      setDraft(null);
      return draft.id
        ? `「${body.name}」を更新しました。`
        : `「${body.name}」を登録しました。店員画面の「入店設定」で、このWi-Fiを使う店舗に選択してください。`;
    });
  }

  function remove(w: WifiNetwork) {
    void run(async () => {
      await api(`/api/admin/wifi/${w.id}`, { method: 'DELETE' });
      setDeleting(null);
      return `「${w.name}」を削除しました。`;
    });
  }

  const clientIp = list?.clientIp ?? null;
  const draftHasClient = !!(draft && clientIp && splitAddresses(draft.addresses).includes(clientIp));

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

      {draft ? (
        <form className="card form" onSubmit={save}>
          <h2>{draft.id ? 'Wi-Fiを編集' : 'Wi-Fiを登録'}</h2>
          <label>
            名前（Wi-Fiの名前・SSIDなど）
            <input
              required
              maxLength={40}
              value={draft.name}
              placeholder="例: Seatly_Shibuya"
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            />
          </label>
          <label>
            接続元IPアドレス / CIDR（1行に1つ）
            <textarea
              required
              rows={3}
              value={draft.addresses}
              placeholder="203.0.113.5"
              onChange={(e) => setDraft({ ...draft, addresses: e.target.value })}
            />
          </label>
          <p className="muted small">
            ブラウザからはWi-Fiの名前を読み取れないため、そのWi-Fiの回線のグローバルIP（固定IP）で判定します。登録したいWi-Fiにこの端末を接続して、下のボタンを押すのが確実です。
          </p>
          {clientIp && !draftHasClient ? (
            <button
              type="button"
              className="link"
              onClick={() => setDraft({ ...draft, addresses: [...splitAddresses(draft.addresses), clientIp].join('\n') })}
            >
              この端末の接続元IP（{clientIp}）を追加
            </button>
          ) : null}
          <div className="row">
            <button type="button" className="btn grow" onClick={() => setDraft(null)}>
              やめる
            </button>
            <button type="submit" className="btn primary grow" disabled={busy}>
              {draft.id ? '保存する' : '登録する'}
            </button>
          </div>
        </form>
      ) : null}

      <section className="card">
        <div className="row between">
          <h2>店舗Wi-Fi</h2>
          {!draft ? (
            <button className="btn primary" onClick={() => setDraft({ id: null, name: '', addresses: '' })}>
              ＋ Wi-Fiを登録
            </button>
          ) : null}
        </div>
        <p className="muted small">
          ここで登録したWi-Fiの中から、店舗ごとに使うWi-Fiを<Link to="/staff/entry-settings">入店設定</Link>
          で選びます。お客さまは、その店舗に選ばれたWi-Fiに接続しているときだけ席を確保できます。
        </p>
        {clientIp ? <p className="muted small">この端末の接続元: {clientIp}</p> : null}

        {!list ? (
          <p className="muted">読み込み中…</p>
        ) : list.networks.length === 0 ? (
          <p className="muted">まだWi-Fiが登録されていません。</p>
        ) : (
          <ul className="list wifi-list">
            {list.networks.map((w) => (
              <li key={w.id}>
                <div className="grow">
                  <strong>📶 {w.name}</strong>
                  {w.includesClient ? <span className="tag ok">この端末が接続中</span> : null}
                  <div className="muted small">
                    {w.addresses.map((a) => (
                      <code key={a}>{a}</code>
                    ))}
                  </div>
                  <div className="muted small">
                    {w.stores.length ? `使用中の店舗: ${w.stores.map((s) => s.name).join('、')}` : 'どの店舗でも使われていません'}
                  </div>
                  {deleting === w.id ? (
                    <div className="row inline-form">
                      <span className="small">
                        {w.stores.length ? 'このWi-Fiしか選んでいない店舗では、席を確保できなくなります。' : ''}削除しますか？
                      </span>
                      <button className="btn danger" disabled={busy} onClick={() => remove(w)}>
                        削除
                      </button>
                      <button className="btn" onClick={() => setDeleting(null)}>
                        やめる
                      </button>
                    </div>
                  ) : null}
                </div>
                <div className="row">
                  <button className="link" onClick={() => setDraft({ id: w.id, name: w.name, addresses: w.addresses.join('\n') })}>
                    編集
                  </button>
                  <button className="link danger" onClick={() => setDeleting(w.id)}>
                    削除
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
