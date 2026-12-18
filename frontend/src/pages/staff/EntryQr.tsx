import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { api } from '../../api';
import { StorePicker } from './StorePicker';
import { useStaffStore } from './staffStore';
import { formatEntryHours, type EntryInfo } from './entryInfo';
import { Link } from 'react-router-dom';

/**
 * Builds the URL customers open by scanning the in-store QR code (see entryToken.ts).
 * Set VITE_PUBLIC_URL when staff open this page on an address customers can't reach (e.g. localhost).
 */
function entryUrl(token: string): string {
  const base: string = import.meta.env.VITE_PUBLIC_URL || window.location.origin;
  const url = new URL('/', base);
  url.searchParams.set('entry', token);
  return url.toString();
}

export function EntryQr() {
  const { stores, store, storeId, setStoreId, error: storeError } = useStaffStore();
  const [qr, setQr] = useState<{ storeId: string; url: string; image: string; info: EntryInfo } | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!storeId) return;
    let alive = true;
    setError('');
    api<EntryInfo & { token: string }>(`/api/staff/stores/${storeId}/entry-qr`)
      .then(async (info) => {
        const url = entryUrl(info.token);
        const image = await QRCode.toDataURL(url, { width: 640, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#2f2a25' } });
        if (alive) setQr({ storeId, url, image, info });
      })
      .catch((err: Error) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, [storeId]);

  async function copy() {
    if (!qr) return;
    try {
      await navigator.clipboard.writeText(qr.url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('コピーできませんでした。URLを長押しして選択してください。');
    }
  }

  const shownError = storeError || error;
  const current = qr && qr.storeId === storeId ? qr : null;

  return (
    <>
      {shownError ? (
        <p className="banner error" role="alert">
          {shownError}
        </p>
      ) : null}
      <section className="card entry-qr">
        <div className="row between no-print">
          <StorePicker stores={stores} storeId={storeId} onChange={setStoreId} />
          {current ? (
            <button className="btn" onClick={() => window.print()}>
              印刷する
            </button>
          ) : null}
        </div>
        {current && store ? (
          <div className="qr-poster">
            <p className="qr-store">{store.name}</p>
            <h2>席のご利用はこちら</h2>
            <img src={current.image} alt={`${store.name} の入店用QRコード`} className="qr-image" />
            <p>
              <strong>店舗のWi-Fiに接続した状態で</strong>スマートフォンのカメラで読み取り、Seatlyにログインしてお好きな空席をお選びください。
            </p>
            {current.info.entryOpenTime ? <p className="qr-hours">受付時間 {formatEntryHours(current.info)}</p> : null}
            <p className="muted small">ご利用は最大2時間、離席は30分までです。</p>
          </div>
        ) : !shownError ? (
          <p className="muted">QRコードを作成中…</p>
        ) : null}
        {current ? (
          <div className="no-print qr-url">
            <p className="muted small">QRコードの読み取り先URL</p>
            <code>{current.url}</code>
            <button className="link" onClick={() => void copy()}>
              {copied ? 'コピーしました' : 'URLをコピー'}
            </button>
            <p className="muted small">
              このQRコードは店舗ごとに固定です。店舗Wi-Fiに接続していないと利用開始できないため、写真で持ち出されても店外からは使えません。
              受付時間: {formatEntryHours(current.info)}／店舗Wi-Fi: {current.info.wifiNetworks.length ? current.info.wifiNetworks.map((w) => w.name).join('、') : '未設定'}（
              <Link to="/staff/entry-settings">入店設定</Link>）
            </p>
          </div>
        ) : null}
      </section>
    </>
  );
}
