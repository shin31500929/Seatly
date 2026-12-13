import { useEffect, useState, type FormEvent } from 'react';
import { api } from '../../api';
import { useAuth } from '../../authContext';
import { StorePicker } from './StorePicker';
import { useStaffStore } from './staffStore';
import { formatEntryHours, type EntryInfo } from './entryInfo';

/** 店舗ごとの入店条件（QRの受付時間・店舗Wi-Fi）。編集は管理者のみ。 */
export function EntrySettings() {
  const { user } = useAuth();
  const canEdit = user?.role === 'ADMIN';
  const { stores, storeId, setStoreId, error: storeError } = useStaffStore();
  const [info, setInfo] = useState<EntryInfo | null>(null);
  const [allDay, setAllDay] = useState(true);
  const [open, setOpen] = useState('07:00');
  const [close, setClose] = useState('22:00');
  const [networks, setNetworks] = useState('');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  function load(next: EntryInfo) {
    setInfo(next);
    setAllDay(!next.entryOpenTime);
    setOpen(next.entryOpenTime ?? '07:00');
    setClose(next.entryCloseTime ?? '22:00');
    setNetworks(next.entryNetworks.join('\n'));
  }

  useEffect(() => {
    if (!storeId) return;
    let alive = true;
    setError('');
    setSaved(false);
    api<EntryInfo>(`/api/staff/stores/${storeId}/entry-qr`)
      .then((next) => alive && load(next))
      .catch((err: Error) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, [storeId]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      const next = await api<EntryInfo>(`/api/admin/stores/${storeId}/entry-settings`, {
        method: 'PUT',
        body: {
          entryOpenTime: allDay ? null : open,
          entryCloseTime: allDay ? null : close,
          entryNetworks: networks.split(/[\s,]+/).filter(Boolean),
        },
      });
      load(next);
      setSaved(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function addMyIp() {
    if (!info?.clientIp) return;
    const list = networks.split(/[\s,]+/).filter(Boolean);
    if (!list.includes(info.clientIp)) setNetworks([...list, info.clientIp].join('\n'));
  }

  const shownError = storeError || error;
  const current = info && info.storeId === storeId ? info : null;

  return (
    <>
      {shownError ? (
        <p className="banner error" role="alert">
          {shownError}
        </p>
      ) : null}
      {saved ? (
        <p className="banner" role="status">
          保存しました。
        </p>
      ) : null}
      <form className="card entry-settings" onSubmit={save}>
        <StorePicker stores={stores} storeId={storeId} onChange={setStoreId} />
        {!current ? (
          <p className="muted">読み込み中…</p>
        ) : (
          <>
            <section>
              <h3>QRの受付時間</h3>
              <p className="muted small">この時間内にだけ、店内QRから席の利用を開始できます。営業時間に合わせて設定してください。</p>
              {canEdit ? (
                <>
                  <label className="check">
                    <input type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} />
                    終日受け付ける
                  </label>
                  {!allDay ? (
                    <div className="row time-range">
                      <label>
                        開始
                        <input type="time" required value={open} onChange={(e) => setOpen(e.target.value)} />
                      </label>
                      <span>〜</span>
                      <label>
                        終了
                        <input type="time" required value={close} onChange={(e) => setClose(e.target.value)} />
                      </label>
                    </div>
                  ) : null}
                  {!allDay && close < open ? <p className="muted small">終了が開始より前のため、日付をまたぐ営業として扱います。</p> : null}
                </>
              ) : (
                <p className="setting-value">{formatEntryHours(current)}</p>
              )}
            </section>

            <section>
              <h3>店舗Wi-Fi</h3>
              <p className="muted small">
                お客さまが店舗Wi-Fiに接続しているときだけ、席の利用を開始できます。店舗回線のグローバルIPアドレス（固定IP）を登録してください。
                IPv6も使っている回線では、IPv6のプレフィックス（例: 2001:db8:1::/48）も登録が必要です。
              </p>
              {canEdit ? (
                <label>
                  IPアドレス / CIDR（1行に1つ）
                  <textarea rows={4} value={networks} onChange={(e) => setNetworks(e.target.value)} placeholder="203.0.113.5" />
                </label>
              ) : current.entryNetworks.length ? (
                <ul className="setting-value">
                  {current.entryNetworks.map((n) => (
                    <li key={n}>
                      <code>{n}</code>
                    </li>
                  ))}
                </ul>
              ) : null}
              {!current.entryNetworks.length ? (
                <p className="error">未登録です。登録するまで、この店舗では誰も席の利用を開始できません。</p>
              ) : null}
              <div className={current.clientOnStoreNetwork ? 'ok-line' : 'muted small'}>
                {current.clientOnStoreNetwork
                  ? `✓ この端末（${current.clientIp}）は店舗Wi-Fiとして登録済みの回線から接続しています`
                  : `この端末の接続元: ${current.clientIp ?? '不明'}（店舗Wi-Fiとしては未登録）`}
              </div>
              {canEdit && current.clientIp && !current.clientOnStoreNetwork ? (
                <button type="button" className="link" onClick={addMyIp}>
                  この端末の接続元IPを追加（店舗Wi-Fiに接続した状態で押してください）
                </button>
              ) : null}
            </section>

            {canEdit ? (
              <button type="submit" className="btn primary" disabled={busy}>
                {busy ? '保存中…' : '保存する'}
              </button>
            ) : (
              <p className="muted small">設定の変更は管理者アカウントで行えます。</p>
            )}
          </>
        )}
      </form>
    </>
  );
}
