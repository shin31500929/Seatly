import { useState, type FormEvent } from 'react';
import { SeatMap } from './SeatMap';
import { api } from '../api';
import type { Gender, Seat, Session } from '../types';
import { capacityRangeFor, seatCapacity, SEAT_TYPE_LABEL } from '../types';

const GENDERS: { value: Gender; label: string }[] = [
  { value: 'NO_ANSWER', label: '回答しない' },
  { value: 'FEMALE', label: '女性' },
  { value: 'MALE', label: '男性' },
  { value: 'OTHER', label: 'その他' },
];

type Props = {
  seat: Seat;
  /** All seats of the store, for picking more seats for a group. */
  seats: Seat[];
  layout: { width: number; height?: number };
  /** Token from the QR code on this seat (see entryToken.ts). */
  entryToken: string;
  storeId: string;
  usageMinutes: number;
  onClose: () => void;
  onStarted: (session: Session) => void;
};

export function CheckInSheet({ seat, seats, layout, entryToken, storeId, usageMinutes, onClose, onStarted }: Props) {
  const [peopleCount, setPeopleCount] = useState(1);
  // Seats the group takes besides the one whose QR was scanned.
  const [extra, setExtra] = useState<string[]>([]);

  const extraSeats = seats.filter((s) => extra.includes(s.id) && s.id !== seat.id);
  const capacity = seatCapacity(seat.type) + extraSeats.reduce((sum, s) => sum + seatCapacity(s.type), 0);
  const range = capacityRangeFor(peopleCount);
  const fits = capacity >= range.min && capacity <= range.max;
  const canAdd = (s: Seat) => s.id !== seat.id && (extra.includes(s.id) || (s.state === 'VACANT' && capacity + seatCapacity(s.type) <= range.max));
  // Seats are short of the party: the group must pick more before it can start.
  const short = capacity < range.min;
  const needMin = range.min - capacity;
  const needMax = range.max - capacity;
  const needLabel = needMin === needMax ? `${needMin}名分` : `${needMin}〜${needMax}名分`;
  // Capacity the group could still add from the vacant seats on the map.
  const addable = seats.filter((s) => s.id !== seat.id && !extra.includes(s.id) && s.state === 'VACANT').reduce((sum, s) => sum + seatCapacity(s.type), 0);
  const notEnoughVacant = short && addable < needMin;

  function changePeople(next: number) {
    const n = Math.min(8, Math.max(1, next));
    setPeopleCount(n);
    // Drop added seats when the party gets smaller than the seats it holds.
    if (capacity > capacityRangeFor(n).max) setExtra([]);
  }

  function toggle(s: Seat) {
    setExtra((prev) => (prev.includes(s.id) ? prev.filter((id) => id !== s.id) : [...prev, s.id]));
  }
  const [gender, setGender] = useState<Gender>('NO_ANSWER');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const session = await api<Session>('/api/sessions/start', {
        method: 'POST',
        body: { storeId, seatId: seat.id, extraSeatIds: extraSeats.map((s) => s.id), peopleCount, gender, entryMethod: 'QR', entryToken },
      });
      onStarted(session);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <form className="sheet" onClick={(e) => e.stopPropagation()} onSubmit={submit} aria-labelledby="checkin-title">
        <h2 id="checkin-title">
          {seat.code} を利用する <span className="tag">{SEAT_TYPE_LABEL[seat.type]}</span>
        </h2>
        <p className="muted">
          利用時間は{usageMinutes / 60}時間です（残り10分を切ると1回だけ延長できます）。利用開始には<strong>店舗のWi-Fiへの接続</strong>が必要です。
        </p>

        <p className="ok-line">✓ 席のQRコードを読み取り済み</p>

        <label>
          人数
          <div className="stepper">
            <button type="button" className="btn" onClick={() => changePeople(peopleCount - 1)} aria-label="減らす">
              −
            </button>
            <output>{peopleCount}名</output>
            <button type="button" className="btn" onClick={() => changePeople(peopleCount + 1)} aria-label="増やす">
              ＋
            </button>
          </div>
        </label>

        <div className="group-seats">
          {fits ? (
            <p className="ok-line">
              ✓ {peopleCount}名で {[seat, ...extraSeats].map((s) => s.code).join('・')}（{capacity}名分）を使います
            </p>
          ) : notEnoughVacant ? (
            <p className="banner error" role="alert">
              空席が足りないため{peopleCount}名分の席を確保できません。人数を減らすか、スタッフにお声がけください。
            </p>
          ) : (
            <p className="banner warn" role="status">
              <strong>席が足りません。</strong>
              {extraSeats.length ? '選んだ席' : `${seat.code}`}だけでは{capacity}名分です。{peopleCount}名で使うには、下の地図で<strong>あと{needLabel}の席を追加</strong>してください。
            </p>
          )}
          <p className="muted small">カウンターは1名、テーブル・テラスは2名の席です。確保できるのは人数以上の最初の偶数人数分までです。</p>
          {peopleCount > seatCapacity(seat.type) || extraSeats.length ? (
            <SeatMap
              seats={seats}
              width={layout.width}
              height={layout.height}
              mySeatId={null}
              selectable={canAdd}
              onSelect={toggle}
              seatClass={(s) =>
                s.id === seat.id ? 'seat-scanned' : extra.includes(s.id) ? 'seat-picked' : short && !notEnoughVacant && canAdd(s) ? 'seat-addable' : ''
              }
            />
          ) : null}
        </div>

        <label>
          性別（任意）
          <select value={gender} onChange={(e) => setGender(e.target.value as Gender)}>
            {GENDERS.map((g) => (
              <option key={g.value} value={g.value}>
                {g.label}
              </option>
            ))}
          </select>
        </label>

        {error ? <p className="error" role="alert">{error}</p> : null}

        <div className="row">
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            キャンセル
          </button>
          <button type="submit" className="btn primary grow" disabled={busy || !fits}>
            {busy
              ? '処理中…'
              : short
                ? notEnoughVacant
                  ? '席が足りません'
                  : `あと${needLabel}の席を選んでください`
                : extraSeats.length
                  ? `${extraSeats.length + 1}席で利用開始`
                  : 'この席で利用開始'}
          </button>
        </div>
      </form>
    </div>
  );
}
