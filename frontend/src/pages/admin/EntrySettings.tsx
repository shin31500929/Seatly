import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import type { EntryInfo } from './entryInfo';

/** 管理画面: この店舗の入店条件（QRの受付時間）。店舗Wi-Fiは「Wi-Fi」タブで登録する。 */
export function EntrySettings() {
  const [info, setInfo] = useState<EntryInfo | null>(null);
  const [allDay, setAllDay] = useState(true);
  const [open, setOpen] = useState('07:00');
  const [close, setClose] = useState('22:00');
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);

  function load(next: EntryInfo) {
    setInfo(next);
    setAllDay(!next.entryOpenTime);
    setOpen(next.entryOpenTime ?? '07:00');
    setClose(next.entryCloseTime ?? '22:00');
  }

  useEffect(() => {
    api<EntryInfo>('/api/admin/store/entry-settings')
      .then(load)
      .catch((err: Error) => setError(err.message));
  }, []);

  async function save(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setSaved(false);
    try {
      const next = await api<EntryInfo>('/api/admin/store/entry-settings', {
        method: 'PUT',
        body: { entryOpenTime: allDay ? null : open, entryCloseTime: allDay ? null : close },
      });
      load(next);
      setSaved(true);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {error ? (
        <p className="banner error" role="alert">
          {error}
        </p>
      ) : null}
      {saved ? (
        <p className="banner" role="status">
          保存しました。
        </p>
      ) : null}
      <form className="card entry-settings" onSubmit={save}>
        {!info ? (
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
              <h3>この店舗のWi-Fi</h3>
              <p className="muted small">お客さまは、ここにあるWi-Fiに接続しているときだけ席を確保できます。</p>
              {info.wifiNetworks.length ? (
                <ul className="setting-value">
                  {info.wifiNetworks.map((w) => (
                    <li key={w.id}>📶 {w.name}</li>
                  ))}
                </ul>
              ) : (
                <p className="error">Wi-Fiが登録されていません。登録するまで、この店舗では誰も席を確保できません。</p>
              )}
              <Link className="small" to="/admin/wifi">
                Wi-Fiを登録・編集する
              </Link>
              <div className={info.clientWifiName ? 'ok-line' : 'muted small'}>
                {info.clientWifiName
                  ? `✓ この端末は「${info.clientWifiName}」から接続しています`
                  : `この端末の接続元: ${info.clientIp ?? '不明'}（この店舗のWi-Fiではありません）`}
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
