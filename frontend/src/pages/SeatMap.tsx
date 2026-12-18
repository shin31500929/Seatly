import type { Seat } from '../types';
import { SEAT_STATE_LABEL, SEAT_TYPE_LABEL } from '../types';

type Props = {
  seats: Seat[];
  width: number;
  /** Floor depth set in the admin layout editor. With it the whole floor is shown as laid out. */
  height?: number;
  /** The customer's seat, or every seat their group holds. */
  mySeatId: string | string[] | null;
  /** true: vacant seats can be tapped (customer). A function decides per seat (staff). */
  selectable: boolean | ((seat: Seat) => boolean);
  onSelect: (seat: Seat) => void;
  /** Extra class per seat, e.g. to flag seats that need staff attention. */
  seatClass?: (seat: Seat) => string;
  /** Second line under the seat code, e.g. remaining time for staff. */
  seatNote?: (seat: Seat) => string | null;
};

export const SEAT_SIZE = 44;

export function SeatMap({ seats, width, height: floorHeight, mySeatId, selectable, onSelect, seatClass, seatNote }: Props) {
  if (seats.length === 0) return <p className="muted">この店舗には席が登録されていません。</p>;

  // Seat x/y are the seat's top-left corner in store-layout units. When the store has a
  // floor size, show the whole floor so customers see the seats where the admin put them.
  // Otherwise crop to the area the seats use so the map doesn't show a mostly empty floor.
  const pad = 16;
  const seatsBottom = Math.max(...seats.map((s) => s.y)) + SEAT_SIZE;
  const minY = floorHeight ? 0 : Math.min(...seats.map((s) => s.y)) - pad;
  const maxY = floorHeight ? Math.max(floorHeight, seatsBottom) : seatsBottom + pad;
  const height = Math.max(maxY - minY, SEAT_SIZE + pad * 2);
  const w = Math.max(width, ...seats.map((s) => s.x + SEAT_SIZE + (floorHeight ? 0 : pad)));

  return (
    <div className="seat-map" style={{ aspectRatio: `${w} / ${height}` }}>
      {seats.map((seat) => {
        const mine = Array.isArray(mySeatId) ? mySeatId.includes(seat.id) : seat.id === mySeatId;
        const available = typeof selectable === 'function' ? selectable(seat) : selectable && seat.state === 'VACANT';
        const note = seatNote?.(seat);
        const extra = seatClass?.(seat);
        return (
          <button
            key={seat.id}
            type="button"
            className={`seat seat-${seat.state.toLowerCase()}${mine ? ' seat-mine' : ''}${extra ? ` ${extra}` : ''}`}
            style={{
              left: `${(seat.x / w) * 100}%`,
              top: `${((seat.y - minY) / height) * 100}%`,
              width: `${(SEAT_SIZE / w) * 100}%`,
            }}
            disabled={!available}
            onClick={() => onSelect(seat)}
            aria-label={`${seat.code} ${SEAT_TYPE_LABEL[seat.type]} ${mine ? 'あなたの席' : SEAT_STATE_LABEL[seat.state]}`}
            title={`${seat.code}（${SEAT_TYPE_LABEL[seat.type]}）${SEAT_STATE_LABEL[seat.state]}`}
          >
            {seat.code}
            {note ? <small className="seat-note">{note}</small> : null}
          </button>
        );
      })}
    </div>
  );
}

export function SeatLegend({ staff = false }: { staff?: boolean }) {
  return (
    <div className="legend">
      <span><i className="dot seat-vacant" />空席</span>
      <span><i className="dot seat-in_use" />利用中</span>
      <span><i className="dot seat-away" />離席中</span>
      {staff ? (
        <span><i className="dot seat-alert" />上限間近（10分以内）</span>
      ) : (
        <span><i className="dot seat-mine" />あなたの席</span>
      )}
    </div>
  );
}
