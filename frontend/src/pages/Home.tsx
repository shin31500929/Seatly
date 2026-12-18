import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useAuth } from '../authContext';
import { getEntryToken } from '../entryToken';
import { useSeatSocket } from '../useSeatSocket';
import type { AppNotification, CurrentSession, Seat, Session, StampDesign, Store } from '../types';
import { RARITY_LABEL, sessionSeats } from '../types';
import { CheckInSheet } from './CheckInSheet';
import { MySessionCard } from './MySessionCard';
import { SeatLegend, SeatMap } from './SeatMap';

const DISMISSED_KEY = 'seatly.dismissedNotifications';

export function Home() {
  const guest = useAuth().user?.guest ?? false;
  const [stores, setStores] = useState<Store[]>([]);
  const [storeId, setStoreId] = useState('');
  const [seats, setSeats] = useState<Seat[]>([]);
  const [current, setCurrent] = useState<CurrentSession | null>(null);
  const [selected, setSelected] = useState<Seat | null>(null);
  const [award, setAward] = useState<{ stamp: StampDesign | null } | null>(null);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [connected, setConnected] = useState(true);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  // The seat whose QR code this browser scanned. Customers use that seat; they don't pick one on the map.
  const [entryToken] = useState(getEntryToken);
  const [scanned, setScanned] = useState<{ storeId: string; seatId: string } | null>(null);

  const session = current?.session ?? null;

  // Time-limit notices are pushed over Socket.IO as they happen; this catches up on ones sent
  // while the page was closed or offline.
  const loadNotifications = useCallback(async () => {
    try {
      setNotifications(await api<AppNotification[]>('/api/notifications/me'));
    } catch {
      // Notices are a nice-to-have; the session card still shows the remaining time.
    }
  }, []);

  const loadCurrent = useCallback(async () => {
    try {
      const res = await api<CurrentSession>('/api/sessions/current');
      setCurrent(res);
      if (res.session) setStoreId(res.session.storeId);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  const loadSeats = useCallback(async (id: string) => {
    if (!id) return;
    try {
      setSeats(await api<Seat[]>(`/api/stores/${id}/seats`));
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    api<Store[]>('/api/stores')
      .then((items) => {
        setStores(items);
        setStoreId((prev) => prev || items[0]?.id || '');
      })
      .catch((err: Error) => setError(err.message));
    void loadCurrent();
  }, [loadCurrent]);

  useEffect(() => {
    void loadSeats(storeId);
  }, [storeId, loadSeats]);

  useEffect(() => {
    if (!entryToken) return;
    api<{ storeId: string; seat: Seat }>('/api/entry/seat', { method: 'POST', body: { entryToken } })
      .then(async (res) => {
        setScanned({ storeId: res.storeId, seatId: res.seat.id });
        setStoreId(res.storeId);
        // Open the check-in sheet right away when the seat is free and no visit is under way.
        const now = await api<CurrentSession>('/api/sessions/current').catch(() => null);
        if (res.seat.state === 'VACANT' && !now?.session) setSelected(res.seat);
      })
      .catch((err: Error) => setError(err.message));
  }, [entryToken]);

  const sessionId = session?.id;
  useEffect(() => {
    if (sessionId) void loadNotifications();
  }, [sessionId, loadNotifications]);

  useSeatSocket({
    onSeatUpdated: (seatId, state) => {
      setSeats((prev) => prev.map((s) => (s.id === seatId ? { ...s, state } : s)));
    },
    onSessionEvent: (event, sessionId, reason) => {
      if (session && sessionId === session.id && event === 'session:force-ended') {
        setNotice(forceEndedNotice(reason));
        void loadCurrent();
      }
    },
    onReconnect: () => {
      void loadSeats(storeId);
      void loadCurrent();
      void loadNotifications();
    },
    onNotification: (n) => setNotifications((prev) => (prev.some((p) => p.id === n.id) ? prev : [n, ...prev])),
    onLayoutChanged: (changed) => {
      if (changed !== storeId) return;
      void loadSeats(storeId);
      // フロアの広さも変わることがあるので店舗情報も読み直す
      api<Store[]>('/api/stores').then(setStores).catch(() => undefined);
    },
    onConnectionChange: setConnected,
  });

  const store = stores.find((s) => s.id === storeId);
  const occupancy = useMemo(() => {
    if (seats.length === 0) return 0;
    return Math.round((seats.filter((s) => s.state !== 'VACANT').length / seats.length) * 100);
  }, [seats]);
  const vacant = seats.filter((s) => s.state === 'VACANT').length;
  const scannedSeat = scanned && scanned.storeId === storeId ? (seats.find((s) => s.id === scanned.seatId) ?? null) : null;

  function handleStarted(started: Session) {
    setSelected(null);
    setNotice('');
    const taken = sessionSeats(started).map((s) => s.id);
    setSeats((prev) => prev.map((s) => (taken.includes(s.id) ? { ...s, state: 'IN_USE' } : s)));
    void loadCurrent();
  }

  function handleEnded(stamp: StampDesign | null) {
    setCurrent((prev) => (prev ? { ...prev, session: null } : prev));
    setAward({ stamp });
    void loadSeats(storeId);
  }

  return (
    <>
      {!connected ? <p className="banner warn">リアルタイム更新が切断されています。再接続中…</p> : null}
      {error ? (
        <p className="banner error" role="alert">
          {error} <button className="link" onClick={() => setError('')}>閉じる</button>
        </p>
      ) : null}
      {notice ? (
        <p className="banner">
          {notice} <button className="link" onClick={() => setNotice('')}>閉じる</button>
        </p>
      ) : null}

      {session && current ? (
        <>
          <SessionNotifications session={session} notifications={notifications} />
          <MySessionCard current={{ ...current, session }} onChanged={loadCurrent} onEnded={handleEnded} />
        </>
      ) : null}

      {store ? (
        <section className="card">
          <div className="row between">
            {stores.length > 1 && !session && !scanned ? (
              <select value={storeId} onChange={(e) => setStoreId(e.target.value)} aria-label="店舗">
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            ) : (
              <h2>{store.name}</h2>
            )}
            <span className="tag">混雑率 {occupancy}%</span>
          </div>
          {!session && scannedSeat ? (
            <div className="scanned-seat">
              <div>
                <span className="muted small">読み取った席</span>
                <strong className="seat-code">{scannedSeat.code}</strong>
              </div>
              {scannedSeat.state === 'VACANT' ? (
                <button className="btn primary" onClick={() => setSelected(scannedSeat)}>
                  この席を利用する
                </button>
              ) : (
                <span className="tag">利用中のため使えません</span>
              )}
            </div>
          ) : null}
          <p className="muted">
            {session
              ? 'お席の状況はリアルタイムで更新されます。'
              : scannedSeat && scannedSeat.state !== 'VACANT'
                ? 'この席はほかの方が利用中です。空いている席（緑）に貼ってあるQRコードを読み取ってください。'
                : scannedSeat
                  ? `空席 ${vacant} / ${seats.length}。ほかの席を使うときは、その席のQRコードを読み取ってください。`
                  : `空席 ${vacant} / ${seats.length}。使いたい席に貼ってあるQRコードを、スマートフォンのカメラで読み取ってください。`}
          </p>
          <SeatMap
            seats={seats}
            width={store.layoutJson.width ?? 360}
            height={store.layoutJson.height}
            mySeatId={session ? sessionSeats(session).map((s) => s.id) : null}
            selectable={false}
            onSelect={() => undefined}
            seatClass={(seat) => (!session && seat.id === scannedSeat?.id ? 'seat-scanned' : '')}
          />
          <SeatLegend />
        </section>
      ) : !error ? (
        <p className="muted">読み込み中…</p>
      ) : null}

      {selected && store && entryToken ? (
        <CheckInSheet
          seat={seats.find((s) => s.id === selected.id) ?? selected}
          seats={seats}
          layout={{ width: store.layoutJson.width ?? 360, height: store.layoutJson.height }}
          entryToken={entryToken}
          storeId={store.id}
          usageMinutes={current?.limits.usageMinutes ?? 120}
          onClose={() => setSelected(null)}
          onStarted={handleStarted}
        />
      ) : null}

      {award ? <StampAward stamp={award.stamp} guest={guest} onClose={() => setAward(null)} /> : null}
    </>
  );
}

/** Shows the newest time-limit notice for the current visit until the user dismisses it. */
function SessionNotifications({ session, notifications }: { session: Session; notifications: AppNotification[] }) {
  const [dismissed, setDismissed] = useState<string[]>(() => JSON.parse(sessionStorage.getItem(DISMISSED_KEY) ?? '[]'));
  const since = new Date(session.startedAt).getTime();
  const items = notifications.filter((n) => new Date(n.createdAt).getTime() >= since);

  const latest = items.find((n) => !dismissed.includes(n.id));
  if (!latest) return null;

  function dismiss() {
    const next = [...dismissed, ...items.map((n) => n.id)];
    setDismissed(next);
    sessionStorage.setItem(DISMISSED_KEY, JSON.stringify(next));
  }

  return (
    <p className="banner warn" role="status">
      🔔 {latest.message} <button className="link" onClick={dismiss}>OK</button>
    </p>
  );
}

function StampAward({ stamp, guest, onClose }: { stamp: StampDesign | null; guest: boolean; onClose: () => void }) {
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet center" onClick={(e) => e.stopPropagation()} role="dialog" aria-labelledby="award-title">
        <h2 id="award-title">ご利用ありがとうございました</h2>
        {stamp ? (
          <>
            <p className="muted">スタンプを獲得しました！</p>
            <div className={`stamp big rarity-${stamp.rarity.toLowerCase()}`}>{stamp.imageEmoji}</div>
            <p>
              <strong>{stamp.title}</strong> <span className="tag">{RARITY_LABEL[stamp.rarity]}</span>
            </p>
          </>
        ) : (
          <p className="muted">お席を解放しました。</p>
        )}
        {guest ? <p className="muted small">次回は新規登録すると、ご利用ごとにスタンプを集められます。</p> : null}
        <div className="row">
          <button className={guest ? 'btn primary grow' : 'btn grow'} onClick={onClose}>
            閉じる
          </button>
          {guest ? null : (
            <Link className="btn primary grow" to="/stamps" onClick={onClose}>
              スタンプを見る
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}

function forceEndedNotice(reason?: string): string {
  if (reason === 'usage_limit')
    return 'ご利用時間（2時間）が終了したため、お席を解放しました。時間切れによる解放のため、スタンプは付きません。';
  if (reason === 'away_limit')
    return '離席時間（30分）を過ぎたため、お席を解放しました。時間切れによる解放のため、スタンプは付きません。';
  return '店員によりお席が解放されました。ご利用ありがとうございました。';
}
