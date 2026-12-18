import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';
import { useSeatSocket } from '../useSeatSocket';
import { useEntryCheck, type EntryCheck } from '../useEntryCheck';
import type { AppNotification, CurrentSession, Seat, Session, StampDesign, Store } from '../types';
import { RARITY_LABEL } from '../types';
import { CheckInSheet } from './CheckInSheet';
import { MySessionCard } from './MySessionCard';
import { SeatLegend, SeatMap } from './SeatMap';

const DISMISSED_KEY = 'seatly.dismissedNotifications';

export function Home() {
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

  const session = current?.session ?? null;
  // 利用中でなければ、QR読み取り後にサーバーで店舗Wi-Fi接続を確認する
  const { check: entry, ok: entryOk, recheck } = useEntryCheck(current !== null && !session);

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

  // 読み取ったQRの店舗を表示する
  const entryStoreId = entry.status === 'done' ? entry.storeId : undefined;
  useEffect(() => {
    if (entryStoreId && !session) setStoreId(entryStoreId);
  }, [entryStoreId, session]);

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

  function handleStarted(started: Session) {
    setSelected(null);
    setNotice('');
    setSeats((prev) => prev.map((s) => (s.id === started.seatId ? { ...s, state: 'IN_USE' } : s)));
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

      {!session && current ? <EntryStatus check={entry} onRecheck={() => void recheck()} /> : null}

      {store ? (
        <section className="card">
          <div className="row between">
            {stores.length > 1 && !session ? (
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
          <p className="muted">
            {session
              ? 'お席の状況はリアルタイムで更新されます。'
              : !entryOk
                ? `空席 ${vacant} / ${seats.length}。店舗Wi-Fiへの接続が確認できると席を選べます。`
                : vacant > 0
                ? `空席 ${vacant} / ${seats.length}。緑の席をタップして利用を始めましょう。`
                : '現在満席です。空き次第この画面に反映されます。'}
          </p>
          <SeatMap
            seats={seats}
            width={store.layoutJson.width ?? 360}
            height={store.layoutJson.height}
            mySeatId={session?.seatId ?? null}
            selectable={!session && entryOk && entryStoreId === storeId}
            onSelect={setSelected}
          />
          <SeatLegend />
        </section>
      ) : !error ? (
        <p className="muted">読み込み中…</p>
      ) : null}

      {selected && store ? (
        <CheckInSheet
          seat={selected}
          storeId={store.id}
          usageMinutes={current?.limits.usageMinutes ?? 120}
          onClose={() => setSelected(null)}
          onStarted={handleStarted}
        />
      ) : null}

      {award ? <StampAward stamp={award.stamp} onClose={() => setAward(null)} /> : null}
    </>
  );
}

const ENTRY_MESSAGES: Record<string, { tone: 'ok' | 'warn' | 'error'; text: string }> = {
  ok: { tone: 'ok', text: '✓ 店舗Wi-Fiへの接続を確認しました。お好きな空席をタップしてください。' },
  not_on_store_wifi: {
    tone: 'warn',
    text: '店舗のWi-Fiに接続していません。スマートフォンを店舗Wi-Fiに接続してから「再確認」を押してください（モバイル回線のままでは席を確保できません）。',
  },
  outside_hours: { tone: 'warn', text: '現在は席の受付時間外です。' },
  wifi_not_configured: { tone: 'error', text: 'この店舗はWi-Fiの設定が完了していないため、席を確保できません。店員にお声がけください。' },
  invalid: { tone: 'error', text: 'このQRコードは使えません。店内に掲示されているQRコードを読み取り直してください。' },
};

/** QR読み取り後の店舗Wi-Fi確認の結果 */
function EntryStatus({ check, onRecheck }: { check: EntryCheck; onRecheck: () => void }) {
  if (check.status === 'no-qr') {
    return <p className="banner">席を確保するには、店舗Wi-Fiに接続した状態で店内のQRコードを読み取ってください。</p>;
  }
  if (check.status === 'checking') {
    return <p className="banner" role="status">店舗Wi-Fiへの接続を確認中…</p>;
  }
  const { tone, text } =
    check.status === 'error' ? { tone: 'error' as const, text: check.message } : (ENTRY_MESSAGES[check.result] ?? ENTRY_MESSAGES.invalid);
  const hours =
    check.status === 'done' && check.result === 'outside_hours' && check.entryOpenTime
      ? `（受付時間 ${check.entryOpenTime}〜${(check.entryCloseTime ?? '') < check.entryOpenTime ? '翌' : ''}${check.entryCloseTime}）`
      : '';
  const canRetry = !(check.status === 'done' && (check.result === 'ok' || check.result === 'invalid'));
  return (
    <p className={`banner entry-${tone}`} role={tone === 'ok' ? 'status' : 'alert'}>
      {text}
      {hours}{' '}
      {canRetry ? (
        <button className="link" onClick={onRecheck}>
          再確認
        </button>
      ) : null}
    </p>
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

function StampAward({ stamp, onClose }: { stamp: StampDesign | null; onClose: () => void }) {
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
        <div className="row">
          <button className="btn grow" onClick={onClose}>
            閉じる
          </button>
          <Link className="btn primary grow" to="/stamps" onClick={onClose}>
            スタンプを見る
          </Link>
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
