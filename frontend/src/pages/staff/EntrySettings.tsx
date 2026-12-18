import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { useAuth } from '../../authContext';
import type { WifiList } from '../admin/wifi';
import { StorePicker } from './StorePicker';
import { useStaffStore } from './staffStore';
import { formatEntryHours, type EntryInfo } from './entryInfo';

/** 店舗ごとの入店条件（QRの受付時間・この店舗で使う店舗Wi-Fi）。編集は管理者のみ。 */
export function EntrySettings() {
  const { user } = useAuth();
  const canEdit = user?.role === 'ADMIN';
  const { stores, storeId, setStoreId, error: storeError } = useStaffStore();
  const [info, setInfo] = useState<EntryInfo | null>(null);
  const [wifiList, setWifiList] = useState<WifiList | null>(null);
  const [allDay, setAllDay] = useState(true);
  const [open, setOpen] = useState('07:00');
  const [close, setClose] = useState('22:00');
  const [wifiIds, setWifiIds] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  function load(next: EntryInfo) {
    setInfo(next);
    setAllDay(!next.entryOpenTime);
    setOpen(next.entryOpenTime ?? '07:00');
    setClose(next.entryCloseTime ?? '22:00');
    setWifiIds(next.wifiNetworks.map((w) => w.id));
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

  useEffect(() => {
    if (!canEdit) return;
    api<WifiList>('/api/admin/wifi')
      .then(setWifiList)
      .catch((err: Error) => setError(err.message));
  }, [canEdit]);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      const next = await api<EntryInfo>(`/api/admin/stores/${storeId}/entry-settings`, {
        method: 'PUT',
        body: { entryOpenTime: allDay ? null : open, entryCloseTime: allDay ? null : close, wifiIds },
      });
      load(next);
      setSaved(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function toggleWifi(id: string, on: boolean) {
    setWifiIds((prev) => (on ? [...prev, id] : prev.filter((x) => x !== id)));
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
              <p className="muted small">この時間内にだけ、席のQRコードから利用を開始できます。営業時間に合わせて設定してください。</p>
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
              <h3>この店舗で使うWi-Fi</h3>
              <p className="muted small">お客さまは、ここで選んだWi-Fiに接続しているときだけ席を確保できます。複数選べます。</p>
              {canEdit ? (
                !wifiList ? (
                  <p className="muted">読み込み中…</p>
                ) : wifiList.networks.length === 0 ? (
                  <p className="muted small">
                    Wi-Fiがまだ登録されていません。先に<Link to="/admin/wifi">管理画面の「Wi-Fi」</Link>で登録してください。
                  </p>
                ) : (
                  <>
                    <ul className="wifi-choices">
                      {wifiList.networks.map((w) => (
                        <li key={w.id}>
                          <label className="check">
                            <input type="checkbox" checked={wifiIds.includes(w.id)} onChange={(e) => toggleWifi(w.id, e.target.checked)} />
                            <span>
                              📶 {w.name}
                              {w.includesClient ? <span className="tag ok">この端末が接続中</span> : null}
                              <span className="muted small wifi-addresses">{w.addresses.join(', ')}</span>
                            </span>
                          </label>
                        </li>
                      ))}
                    </ul>
                    <Link className="small" to="/admin/wifi">
                      Wi-Fiを登録・編集する
                    </Link>
                  </>
                )
              ) : current.wifiNetworks.length ? (
                <ul className="setting-value">
                  {current.wifiNetworks.map((w) => (
                    <li key={w.id}>📶 {w.name}</li>
                  ))}
                </ul>
              ) : null}
              {(canEdit ? wifiIds.length === 0 : current.wifiNetworks.length === 0) ? (
                <p className="error">Wi-Fiが選ばれていません。選ぶまで、この店舗では誰も席を確保できません。</p>
              ) : null}
              <div className={current.clientWifiName ? 'ok-line' : 'muted small'}>
                {current.clientWifiName
                  ? `✓ この端末は「${current.clientWifiName}」から接続しています`
                  : `この端末の接続元: ${current.clientIp ?? '不明'}（この店舗のWi-Fiではありません）`}
              </div>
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
