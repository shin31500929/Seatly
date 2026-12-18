import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ApiError, api } from '../../api';
import { formatDuration, formatTime } from '../../format';
import { useNow } from '../../useNow';
import { useSeatSocket } from '../../useSeatSocket';
import type { StaffSeat, StaffSeats } from '../../types';
import { SEAT_TYPE_LABEL } from '../../types';
import { SeatLegend, SeatMap } from '../SeatMap';
import { ALERT_MS, sessionTiming, shortLeft } from './seatTiming';

/** 店員の座席モニター。表示するのは、管理者がこの店員アカウントに設定した担当店舗だけ。 */
export function SeatMonitor() {
  const [data, setData] = useState<StaffSeats | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [noStore, setNoStore] = useState(false);
  const [notice, setNotice] = useState('');
  const [connected, setConnected] = useState(true);
  const now = useNow(1000);

  const load = useCallback(async () => {
    try {
      setData(await api<StaffSeats>('/api/staff/seats'));
      setNoStore(false);
      setError('');
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setData(null);
        setNoStore(true);
        setError('');
        return;
      }
      setError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  const store = data?.store;

  // Seat and session events arrive in bursts (seat:updated + session:*), so refetch once per burst.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleLoad = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void load(), 250);
  }, [load]);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);

  useSeatSocket({
    onSeatUpdated: (seatId, state) => {
      // Recolour at once, then fetch the session details behind the change.
      setData((prev) => (prev ? { ...prev, seats: prev.seats.map((s) => (s.id === seatId ? { ...s, state } : s)) } : prev));
      scheduleLoad();
    },
    onSessionEvent: scheduleLoad,
    onReconnect: scheduleLoad,
    // 担当店舗の配置が変わったとき、または担当店舗がまだないとき（設定されたかもしれない）に読み直す
    onLayoutChanged: (changed) => {
      if (!store || changed === store.id) scheduleLoad();
    },
    onConnectionChange: setConnected,
  });

  const seats = useMemo(() => data?.seats ?? [], [data]);
  const limits = data?.limits ?? { usageMinutes: 120, awayMinutes: 30 };
  const occupied = seats.filter((s) => s.session);
  const timings = new Map(occupied.map((s) => [s.id, sessionTiming(s.session!, limits, now)]));
  // A group holding several seats is listed once (under its first seat).
  const byUrgency = occupied.filter((s, i) => occupied.findIndex((o) => o.session!.id === s.session!.id) === i).sort((a, b) => timings.get(a.id)!.nextLeft - timings.get(b.id)!.nextLeft);

  const vacant = seats.filter((s) => s.state === 'VACANT').length;
  const away = seats.filter((s) => s.state === 'AWAY').length;
  const inUse = seats.length - vacant - away;
  const alerts = occupied.filter((s) => timings.get(s.id)!.alert).length;
  const occupancy = seats.length ? Math.round(((seats.length - vacant) / seats.length) * 100) : 0;

  const selected = seats.find((s) => s.id === selectedId) ?? null;

  function handleReleased(seat: StaffSeat) {
    setSelectedId(null);
    const sessionId = seat.session?.id;
    setNotice(`${groupCodes(seat)} を解放しました。`);
    setData((prev) =>
      prev
        ? { ...prev, seats: prev.seats.map((s) => (s.id === seat.id || (sessionId && s.session?.id === sessionId) ? { ...s, state: 'VACANT', session: null } : s)) }
        : prev,
    );
    void load();
  }

  const shownError = error;

  return (
    <>
      {!connected ? <p className="banner warn">リアルタイム更新が切断されています。再接続中…</p> : null}
      {shownError ? (
        <p className="banner error" role="alert">
          {shownError} <button className="link" onClick={() => void load()}>再読み込み</button>
        </p>
      ) : null}
      {notice ? (
        <p className="banner" role="status">
          {notice} <button className="link" onClick={() => setNotice('')}>閉じる</button>
        </p>
      ) : null}

      {store && data ? (
        <>
          <section className="card">
            <div className="row between">
              <h2>{store.name}</h2>
              <span className="tag">混雑率 {occupancy}%</span>
            </div>
            <div className="stats">
              <Stat label="空席" value={vacant} total={seats.length} kind="vacant" />
              <Stat label="利用中" value={inUse} kind="in-use" />
              <Stat label="離席中" value={away} kind="away" />
              <Stat label="上限間近" value={alerts} kind="alert" />
            </div>
            <SeatMap
              seats={seats}
              width={store.layoutJson.width ?? 360}
              height={store.layoutJson.height}
              mySeatId={null}
              selectable={(seat) => Boolean((seat as StaffSeat).session)}
              onSelect={(seat) => setSelectedId(seat.id)}
              seatClass={(seat) => (timings.get(seat.id)?.alert ? 'seat-alert' : '')}
              seatNote={(seat) => {
                const t = timings.get(seat.id);
                return t ? shortLeft(t.nextLeft) : null;
              }}
            />
            <SeatLegend staff />
          </section>

          <section className="card">
            <h3>利用中の席（残り時間が短い順）</h3>
            {byUrgency.length === 0 ? (
              <p className="muted">現在、利用中の席はありません。</p>
            ) : (
              <ul className="list staff-list">
                {byUrgency.map((seat) => {
                  const s = seat.session!;
                  const t = timings.get(seat.id)!;
                  return (
                    <li key={seat.id}>
                      <button className="staff-row" onClick={() => setSelectedId(seat.id)}>
                        <span className={`seat-chip seat-${seat.state.toLowerCase()}`}>{groupCodes(seat)}</span>
                        <span className="grow">
                          <strong>{s.userName}</strong>
                          <span className="muted small">
                            {' '}
                            {s.peopleCount}名・{formatTime(s.startedAt)}から
                          </span>
                          <br />
                          <span className={`tag ${s.state === 'AWAY' ? 'tag-away' : 'tag-active'}`}>
                            {s.state === 'AWAY' ? '離席中' : '利用中'}
                          </span>
                        </span>
                        <span className={`left ${t.nextLeft <= 0 ? 'over' : t.alert ? 'warn' : ''}`}>
                          <small>{t.nextKind === 'away' ? '離席残り' : '利用残り'}</small>
                          {t.nextLeft <= 0 ? '超過' : formatDuration(t.nextLeft)}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="muted small">
              利用{limits.usageMinutes / 60}時間（延長した席は延長分を含む）・離席{limits.awayMinutes}分を過ぎた席は、1分以内に自動で解放されます。
            </p>
          </section>
        </>
      ) : noStore ? (
        <section className="card">
          <h2>担当店舗が設定されていません</h2>
          <p className="muted">管理者に、このアカウントの担当店舗を「アカウント」画面で設定してもらってください。設定されたら、再読み込みすると座席が表示されます。</p>
          <button className="btn" onClick={() => void load()}>
            再読み込み
          </button>
        </section>
      ) : !shownError ? (
        <p className="muted">読み込み中…</p>
      ) : null}

      {selected?.session ? (
        <ReleaseSheet seat={selected} limits={limits} now={now} onClose={() => setSelectedId(null)} onReleased={handleReleased} onStale={load} />
      ) : null}
    </>
  );
}

function Stat({ label, value, total, kind }: { label: string; value: number; total?: number; kind: string }) {
  return (
    <div className={`stat stat-${kind}`}>
      <span>{label}</span>
      <strong>
        {value}
        {total !== undefined ? <small> / {total}</small> : null}
      </strong>
    </div>
  );
}

type SheetProps = {
  seat: StaffSeat;
  limits: { usageMinutes: number; awayMinutes: number };
  now: number;
  onClose: () => void;
  onReleased: (seat: StaffSeat) => void;
  onStale: () => void;
};

function ReleaseSheet({ seat, limits, now, onClose, onReleased, onStale }: SheetProps) {
  const session = seat.session!;
  const t = sessionTiming(session, limits, now);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function release() {
    setBusy(true);
    setError('');
    try {
      await api(`/api/staff/sessions/${session.id}/force-end`, { method: 'POST' });
      onReleased(seat);
    } catch (err) {
      setError((err as Error).message);
      setConfirm(false);
      onStale();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet" onClick={(e) => e.stopPropagation()} role="dialog" aria-labelledby="release-title">
        <div className="row between">
          <div>
            <p className="muted">{SEAT_TYPE_LABEL[seat.type]}</p>
            <h2 id="release-title" className="seat-code">
              {groupCodes(seat)}
            </h2>
          </div>
          <span className={`tag ${session.state === 'AWAY' ? 'tag-away' : 'tag-active'}`}>
            {session.state === 'AWAY' ? '離席中' : '利用中'}
          </span>
        </div>
        <dl className="facts">
          <dt>利用者</dt>
          <dd>{session.userName}</dd>
          <dt>人数</dt>
          <dd>{session.peopleCount}名</dd>
          <dt>利用開始</dt>
          <dd>{formatTime(session.startedAt)}</dd>
          {session.awayStartedAt ? (
            <>
              <dt>離席開始</dt>
              <dd>{formatTime(session.awayStartedAt)}</dd>
            </>
          ) : null}
        </dl>
        {t.awayLeft !== null ? <Remaining label="離席の残り時間" ms={t.awayLeft} /> : null}
        <Remaining label="利用の残り時間" ms={t.usageLeft} />

        {error ? (
          <p className="error" role="alert">
            {error}
          </p>
        ) : null}

        {confirm ? (
          <div className="confirm">
            <p>
              <strong>{groupCodes(seat)}</strong> を強制的に解放しますか？お客様の画面にも「店員により解放されました」と表示されます。
            </p>
            <div className="row">
              <button className="btn" onClick={() => setConfirm(false)} disabled={busy}>
                戻る
              </button>
              <button className="btn danger grow" onClick={() => void release()} disabled={busy}>
                {busy ? '処理中…' : '解放する'}
              </button>
            </div>
          </div>
        ) : (
          <div className="row">
            <button className="btn grow" onClick={onClose}>
              閉じる
            </button>
            <button className="btn danger grow" onClick={() => setConfirm(true)}>
              席を強制解放
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function Remaining({ label, ms }: { label: string; ms: number }) {
  const state = ms <= 0 ? 'over' : ms <= ALERT_MS ? 'warn' : 'ok';
  return (
    <div className={`timer timer-${state}`}>
      <span>{label}</span>
      <strong>{ms <= 0 ? '超過' : formatDuration(ms)}</strong>
    </div>
  );
}

/** Seat codes of the whole group holding this seat, e.g. "S-01・S-02". */
function groupCodes(seat: StaffSeat): string {
  const codes = seat.session?.seatCodes;
  return codes && codes.length > 1 ? codes.join('・') : seat.code;
}
