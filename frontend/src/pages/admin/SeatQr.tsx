import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Link } from 'react-router-dom';
import { api } from '../../api';
import { SEAT_TYPE_LABEL, type SeatType } from '../../types';
import { StorePicker } from '../../shared/StorePicker';
import { ADMIN_STORE_KEY, useStoreSelection } from '../../shared/storeSelection';
import { formatEntryHours, type EntryInfo } from './entryInfo';

/**
 * Builds the URL customers open by scanning a seat's QR code (see entryToken.ts).
 * Set VITE_PUBLIC_URL when staff open this page on an address customers can't reach (e.g. localhost).
 */
function entryUrl(token: string): string {
  const base: string = import.meta.env.VITE_PUBLIC_URL || window.location.origin;
  const url = new URL('/', base);
  url.searchParams.set('entry', token);
  return url.toString();
}

type SeatQr = { id: string; code: string; type: SeatType; url: string; image: string };

/** One QR code per seat (admin only). Print them and stick each on its seat; customers scan the one on their seat. */
export function SeatQr() {
  const { stores, store, storeId, setStoreId, error: storeError } = useStoreSelection(ADMIN_STORE_KEY);
  const [qr, setQr] = useState<{ storeId: string; seats: SeatQr[]; info: EntryInfo } | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');

  useEffect(() => {
    if (!storeId) return;
    let alive = true;
    setError('');
    api<EntryInfo>(`/api/admin/stores/${storeId}/seat-qr`)
      .then(async (info) => {
        const seats = await Promise.all(
          (info.seats ?? []).map(async (seat) => {
            const url = entryUrl(seat.token);
            const image = await QRCode.toDataURL(url, { width: 480, margin: 2, errorCorrectionLevel: 'M', color: { dark: '#2f2a25' } });
            return { id: seat.id, code: seat.code, type: seat.type, url, image };
          }),
        );
        if (alive) setQr({ storeId, seats, info });
      })
      .catch((err: Error) => alive && setError(err.message));
    return () => {
      alive = false;
    };
  }, [storeId]);

  async function copy(seat: SeatQr) {
    try {
      await navigator.clipboard.writeText(seat.url);
      setCopied(seat.id);
      setTimeout(() => setCopied(''), 2000);
    } catch {
      setError('コピーできませんでした。');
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
          {current?.seats.length ? (
            <button className="btn" onClick={() => window.print()}>
              すべて印刷
            </button>
          ) : null}
        </div>
        {current ? (
          <div className="no-print">
            <p className="muted small">
              席ごとのQRコードです。印刷して、それぞれの席に貼ってください。お客様は自分の席のQRコードを読み取って利用を始めます（席は地図から選べません）。
              QRコードは席ごとに固定で、店舗Wi-Fiに接続していないと利用開始できないため、写真で持ち出されても店外からは使えません。
            </p>
            <p className="muted small">
              受付時間: {formatEntryHours(current.info)}／店舗Wi-Fi:{' '}
              {current.info.wifiNetworks.length ? current.info.wifiNetworks.map((w) => w.name).join('、') : '未設定'}（
              <Link to="/admin/entry-settings">入店設定</Link>）
            </p>
          </div>
        ) : null}
        {current && store ? (
          current.seats.length ? (
            <div className="seat-qr-grid">
              {current.seats.map((seat) => (
                <div key={seat.id} className="seat-qr">
                  <p className="qr-store">{store.name}</p>
                  <p className="seat-qr-code">{seat.code}</p>
                  <img src={seat.image} alt={`${seat.code} のQRコード`} className="qr-image" />
                  <p className="small">
                    <strong>店舗のWi-Fiに接続して</strong>読み取ると、この席の利用を始められます。
                  </p>
                  <p className="muted small">
                    {SEAT_TYPE_LABEL[seat.type]}・最大2時間・離席30分まで
                    {current.info.entryOpenTime ? `・受付 ${formatEntryHours(current.info)}` : ''}
                  </p>
                  <button className="link no-print" onClick={() => void copy(seat)}>
                    {copied === seat.id ? 'コピーしました' : 'URLをコピー'}
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <p className="muted">この店舗には席が登録されていません。管理画面で席を追加してください。</p>
          )
        ) : !shownError ? (
          <p className="muted">QRコードを作成中…</p>
        ) : null}
      </section>
    </>
  );
}
