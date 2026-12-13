import type { Seat } from '../types';
import { SEAT_STATE_LABEL, SEAT_TYPE_LABEL } from '../types';

type Props = {
  seats: Seat[];
  width: number;
  mySeatId: string | null;
  selectable: boolean;
  onSelect: (seat: Seat) => void;
};

const SEAT_SIZE = 44;

export function SeatMap({ seats, width, mySeatId, selectable, onSelect }: Props) {
  if (seats.length === 0) return <p className="muted">この店舗には席が登録されていません。</p>;

  // Seat x/y are the seat's top-left corner in store-layout units. Crop the layout to
  // the area the seats use so the map doesn't show a mostly empty floor.
  const pad = 16;
  const minY = Math.min(...seats.map((s) => s.y)) - pad;
  const maxY = Math.max(...seats.map((s) => s.y)) + SEAT_SIZE + pad;
  const height = Math.max(maxY - minY, SEAT_SIZE + pad * 2);
  const w = Math.max(width, ...seats.map((s) => s.x + SEAT_SIZE + pad));

  return (
    <div className="seat-map" style={{ aspectRatio: `${w} / ${height}` }}>
      {seats.map((seat) => {
        const mine = seat.id === mySeatId;
        const available = selectable && seat.state === 'VACANT';
        return (
          <button
            key={seat.id}
            className={`seat seat-${seat.state.toLowerCase()}${mine ? ' seat-mine' : ''}`}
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
          </button>
        );
      })}
    </div>
  );
}

export function SeatLegend() {
  return (
    <div className="legend">
      <span><i className="dot seat-vacant" />空席</span>
      <span><i className="dot seat-in_use" />利用中</span>
      <span><i className="dot seat-away" />離席中</span>
      <span><i className="dot seat-mine" />あなたの席</span>
    </div>
  );
}
