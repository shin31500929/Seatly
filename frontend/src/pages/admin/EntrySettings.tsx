import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { StorePicker } from '../../shared/StorePicker';
import { ADMIN_STORE_KEY, useStoreSelection } from '../../shared/storeSelection';
import type { EntryInfo } from './entryInfo';
import type { WifiList } from './wifi';

/** 管理者コンソール: 店舗ごとの入店条件（QRの受付時間・この店舗で使う店舗Wi-Fi）の設定。 */
export function EntrySettings() {
  const { stores, storeId, setStoreId, error: storeError } = useStoreSelection(ADMIN_STORE_KEY);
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
    api<EntryInfo>(`/api/admin/stores/${storeId}/entry-settings`)
      .then((next) => alive && load(next))
      .catch((err: Error) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, [storeId]);

  useEffect(() => {
    api<WifiList>('/api/admin/wifi')
      .then(setWifiList)
      .catch((err: Error) => setError(err.message));
  }, []);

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
            </section>

            <section>
              <h3>この店舗で使うWi-Fi</h3>
              <p className="muted small">お客さまは、ここで選んだWi-Fiに接続しているときだけ席を確保できます。複数選べます。</p>
              {!wifiList ? (
                <p className="muted">読み込み中…</p>
              ) : wifiList.networks.length === 0 ? (
                <p className="muted small">
                  Wi-Fiがまだ登録されていません。先に<Link to="/admin/wifi">「Wi-Fi」タブ</Link>で登録してください。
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
              )}
              {wifiIds.length === 0 ? (
                <p className="error">Wi-Fiが選ばれていません。選ぶまで、この店舗では誰も席を確保できません。</p>
              ) : null}
              <div className={current.clientWifiName ? 'ok-line' : 'muted small'}>
                {current.clientWifiName
                  ? `✓ この端末は「${current.clientWifiName}」から接続しています`
                  : `この端末の接続元: ${current.clientIp ?? '不明'}（この店舗のWi-Fiではありません）`}
              </div>
            </section>

            <button type="submit" className="btn primary" disabled={busy}>
              {busy ? '保存中…' : '保存する'}
            </button>
          </>
        )}
      </form>
    </>
  );
}
