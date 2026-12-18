import { useMemo, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { Seat } from '../../types';
import { SEAT_TYPE_LABEL } from '../../types';
import { SEAT_SIZE } from '../SeatMap';

/** Seats snap to this grid (store-layout units) while dragging. */
const GRID = 8;
/** Grid lines drawn on the floor, every N units. */
const GRID_LINE = 40;
const MIN_W = 200;
const MIN_H = 120;
const MAX = 2000;

export type Layout = {
  width: number;
  height: number;
  seats: { id: string; x: number; y: number }[];
};

type Props = {
  seats: Seat[];
  width: number;
  height: number;
  busy: boolean;
  onSave: (layout: Layout) => void;
  onCancel: () => void;
};

type Pos = { x: number; y: number };
type Drag = {
  id: string;
  pointerId: number;
  startX: number;
  startY: number;
  from: Pos;
  moved: boolean;
};

const snap = (n: number) => Math.round(n / GRID) * GRID;
const posIn = (pos: Record<string, Pos>, s: Seat): Pos => pos[s.id] ?? { x: s.x, y: s.y };
const clampTo = (n: number, max: number) => Math.min(Math.max(0, n), Math.max(0, max));

/**
 * Drag-and-drop floor plan for one store. Seats are dragged (mouse or finger) on a floor of
 * the store's size; nothing is saved until 「配置を保存」, which sends every position at once.
 */
export function FloorEditor({ seats, width, height, busy, onSave, onCancel }: Props) {
  const floorRef = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const [pos, setPos] = useState<Record<string, Pos>>(() => Object.fromEntries(seats.map((s) => [s.id, { x: s.x, y: s.y }])));
  const [floorW, setFloorW] = useState(width);
  const [floorH, setFloorH] = useState(height);
  const [selected, setSelected] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  // A seat added elsewhere while this editor is open starts where it was saved.
  const posOf = (s: Seat): Pos => posIn(pos, s);

  // The floor can't be made smaller than the area the seats already use.
  const minW = Math.max(MIN_W, ...seats.map((s) => posOf(s).x + SEAT_SIZE));
  const minH = Math.max(MIN_H, ...seats.map((s) => posOf(s).y + SEAT_SIZE));
  const w = Math.max(floorW || 0, minW);
  const h = Math.max(floorH || 0, minH);
  const sizeOk = floorW >= minW && floorH >= minH && floorW <= MAX && floorH <= MAX;

  const changed = seats.some((s) => posOf(s).x !== s.x || posOf(s).y !== s.y) || floorW !== width || floorH !== height;

  // Seats whose squares overlap: shown in red so they can be pulled apart before saving.
  const overlapping = useMemo(() => {
    const ids = new Set<string>();
    for (let i = 0; i < seats.length; i++) {
      for (let j = i + 1; j < seats.length; j++) {
        const a = posIn(pos, seats[i]);
        const b = posIn(pos, seats[j]);
        if (Math.abs(a.x - b.x) < SEAT_SIZE && Math.abs(a.y - b.y) < SEAT_SIZE) {
          ids.add(seats[i].id);
          ids.add(seats[j].id);
        }
      }
    }
    return ids;
  }, [seats, pos]);

  function place(id: string, x: number, y: number) {
    setPos((prev) => ({
      ...prev,
      [id]: { x: clampTo(x, w - SEAT_SIZE), y: clampTo(y, h - SEAT_SIZE) },
    }));
  }

  function onPointerDown(e: PointerEvent<HTMLButtonElement>, seat: Seat) {
    if (busy) return;
    e.preventDefault(); // no text selection or page scroll while dragging
    e.currentTarget.focus();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {
      id: seat.id,
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      from: posOf(seat),
      moved: false,
    };
    setSelected(seat.id);
  }

  function onPointerMove(e: PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    const rect = floorRef.current?.getBoundingClientRect();
    if (!d || d.pointerId !== e.pointerId || !rect) return;
    const scale = w / rect.width; // layout units per screen pixel
    const dx = (e.clientX - d.startX) * scale;
    const dy = (e.clientY - d.startY) * scale;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    if (!d.moved) {
      d.moved = true;
      setDragging(d.id);
    }
    place(d.id, snap(d.from.x + dx), snap(d.from.y + dy));
  }

  function onPointerUp(e: PointerEvent<HTMLButtonElement>) {
    if (drag.current?.pointerId !== e.pointerId) return;
    drag.current = null;
    setDragging(null);
  }

  function nudge(dx: number, dy: number) {
    if (!sel) return;
    const p = posOf(sel);
    place(sel.id, p.x + dx, p.y + dy);
  }

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>, seat: Seat) {
    const step = e.shiftKey ? GRID * 5 : GRID;
    const keys: Record<string, [number, number]> = {
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
    };
    const move = keys[e.key];
    if (!move) return;
    e.preventDefault();
    setSelected(seat.id);
    const p = posOf(seat);
    place(seat.id, p.x + move[0], p.y + move[1]);
  }

  function fitToSeats() {
    const pad = 16;
    setFloorW(Math.max(MIN_W, Math.min(MAX, Math.max(...seats.map((s) => posOf(s).x + SEAT_SIZE)) + pad)));
    setFloorH(Math.max(MIN_H, Math.min(MAX, Math.max(...seats.map((s) => posOf(s).y + SEAT_SIZE)) + pad)));
  }

  function reset() {
    setPos(Object.fromEntries(seats.map((s) => [s.id, { x: s.x, y: s.y }])));
    setFloorW(width);
    setFloorH(height);
    setSelected(null);
  }

  function save() {
    onSave({
      width: floorW,
      height: floorH,
      seats: seats.map((s) => ({ id: s.id, ...posOf(s) })),
    });
  }

  const sel = seats.find((s) => s.id === selected);

  return (
    <div className="floor-editor">
      <p className="muted small">
        席をドラッグして実際の店内の位置に動かしてください（指でも動かせます）。お客様と店員の座席マップは、この配置図どおりに表示されます。
      </p>

      <div className="row floor-size">
        <label>
          フロアの幅
          <input type="number" min={minW} max={MAX} step={10} required value={floorW || ''} onChange={(e) => setFloorW(Math.round(Number(e.target.value)))} />
        </label>
        <label>
          フロアの奥行き
          <input type="number" min={minH} max={MAX} step={10} required value={floorH || ''} onChange={(e) => setFloorH(Math.round(Number(e.target.value)))} />
        </label>
        <button type="button" className="btn" onClick={fitToSeats} disabled={seats.length === 0}>
          席に合わせる
        </button>
      </div>
      {!sizeOk ? (
        <p className="error small" role="alert">
          フロアは幅 {minW}〜{MAX}、奥行き {minH}〜{MAX} の範囲にしてください（席がはみ出さない大きさが必要です）。
        </p>
      ) : null}

      <div
        ref={floorRef}
        className="seat-map floor"
        style={{
          aspectRatio: `${w} / ${h}`,
          backgroundSize: `${(GRID_LINE / w) * 100}% ${(GRID_LINE / h) * 100}%`,
        }}
      >
        {seats.map((seat) => {
          const p = posOf(seat);
          const classes = [
            'seat',
            `seat-${seat.state.toLowerCase()}`,
            'seat-draggable',
            seat.id === selected ? 'seat-editing' : '',
            seat.id === dragging ? 'seat-dragging' : '',
            overlapping.has(seat.id) ? 'seat-overlap' : '',
          ];
          return (
            <button
              key={seat.id}
              type="button"
              className={classes.filter(Boolean).join(' ')}
              style={{
                left: `${(p.x / w) * 100}%`,
                top: `${(p.y / h) * 100}%`,
                width: `${(SEAT_SIZE / w) * 100}%`,
              }}
              onPointerDown={(e) => onPointerDown(e, seat)}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onKeyDown={(e) => onKeyDown(e, seat)}
              onClick={() => setSelected(seat.id)}
              aria-label={`${seat.code} ${SEAT_TYPE_LABEL[seat.type]} 横${p.x} 縦${p.y}（矢印キーで移動）`}
            >
              {seat.code}
            </button>
          );
        })}
      </div>

      <div className="row between floor-status">
        <span className="muted small">{sel ? `${sel.code}: 横 ${posOf(sel).x} / 縦 ${posOf(sel).y}` : '席を選ぶと矢印ボタンで細かく動かせます'}</span>
        <div className="nudge" aria-label="選んだ席を動かす">
          <button type="button" className="btn" disabled={!sel} onClick={() => nudge(0, -GRID)} aria-label="上へ">
            ↑
          </button>
          <button type="button" className="btn" disabled={!sel} onClick={() => nudge(-GRID, 0)} aria-label="左へ">
            ←
          </button>
          <button type="button" className="btn" disabled={!sel} onClick={() => nudge(GRID, 0)} aria-label="右へ">
            →
          </button>
          <button type="button" className="btn" disabled={!sel} onClick={() => nudge(0, GRID)} aria-label="下へ">
            ↓
          </button>
        </div>
      </div>
      {overlapping.size ? (
        <p className="banner warn small" role="status">
          赤枠の席が重なっています。少し離すとお客様が選びやすくなります。
        </p>
      ) : null}

      <div className="row">
        <button type="button" className="btn grow" onClick={onCancel} disabled={busy}>
          やめる
        </button>
        <button type="button" className="btn grow" onClick={reset} disabled={busy || !changed}>
          元に戻す
        </button>
        <button type="button" className="btn primary grow" onClick={save} disabled={busy || !changed || !sizeOk}>
          保存する
        </button>
      </div>
    </div>
  );
}
