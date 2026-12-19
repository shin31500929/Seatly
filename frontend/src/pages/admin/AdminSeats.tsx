import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api';
import { useAuth } from '../../authContext';
import { useSeatSocket } from '../../useSeatSocket';
import type { AdminStore, Seat, SeatType } from '../../types';
import { MAX_TERRACE_CAPACITY, SEAT_STATE_LABEL, SEAT_TYPE_LABEL } from '../../types';
import { SeatMap } from '../SeatMap';
import { AccountCard } from './AccountCard';
import { FloorEditor, type Layout } from './FloorEditor';

const NEW_ID = '__new__';
const STEP = 10;
const SEAT_SIZE = 44;

/** capacity はテラス席の人数（ほかの種類では送っても無視される） */
type Draft = { code: string; type: SeatType; capacity: number; x: number; y: number };

const PREFIX: Record<SeatType, string> = { COUNTER: 'C', TABLE: 'S', TERRACE: 'T' };

/** Suggests the next free code for a seat type, e.g. C-03 after C-01, C-02. */
function nextCode(seats: Seat[], type: SeatType): string {
  const prefix = PREFIX[type];
  const used = new Set(seats.map((s) => s.code));
  for (let n = 1; n < 1000; n++) {
    const code = `${prefix}-${String(n).padStart(2, '0')}`;
    if (!used.has(code)) return code;
  }
  return '';
}

/** Puts a new seat to the right of the last one, wrapping to a new row at the layout edge. */
function nextPosition(seats: Seat[], width: number): { x: number; y: number } {
  if (seats.length === 0) return { x: 16, y: 16 };
  const last = [...seats].sort((a, b) => a.y - b.y || a.x - b.x).at(-1)!;
  const x = last.x + SEAT_SIZE + 12;
  if (x + SEAT_SIZE <= width) return { x, y: last.y };
  return { x: 16, y: Math.max(...seats.map((s) => s.y)) + SEAT_SIZE + 12 };
}

const clamp = (n: number) => Math.min(2000, Math.max(0, Math.round(n)));

/** 管理画面: ログイン中の店舗の店舗名と座席（追加・編集・削除・配置図）。 */
export function AdminSeats() {
  const [store, setStore] = useState<AdminStore | null>(null);
  const [seats, setSeats] = useState<Seat[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [storeForm, setStoreForm] = useState<{ name: string } | null>(null);
  /** 店舗削除の確認欄に入力した店舗名（null なら確認欄を閉じている） */
  const [storeDeleteName, setStoreDeleteName] = useState<string | null>(null);
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [arranging, setArranging] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const storeId = store?.id ?? '';
  const width = store?.layoutJson.width ?? 360;
  const height = store?.layoutJson.height;

  const loadStore = useCallback(async () => {
    setStore(await api<AdminStore>('/api/admin/store'));
  }, []);

  const loadSeats = useCallback(async () => {
    const items = await api<Seat[]>('/api/admin/seats');
    setSeats(items.sort((a, b) => a.code.localeCompare(b.code)));
  }, []);

  useEffect(() => {
    Promise.all([loadStore(), loadSeats()]).catch((err: Error) => setError(err.message));
  }, [loadStore, loadSeats]);

  // Keep seat colours current so the admin can see which seats are free to delete.
  useSeatSocket({
    onSeatUpdated: (seatId, state) => setSeats((prev) => prev.map((s) => (s.id === seatId ? { ...s, state } : s))),
    onReconnect: () => void loadSeats(),
  });

  async function run(action: () => Promise<string>) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      setNotice(await action());
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // ---- store ----
  function submitStore(e: FormEvent) {
    e.preventDefault();
    if (!storeForm) return;
    const name = storeForm.name.trim();
    void run(async () => {
      await api('/api/admin/store', { method: 'PATCH', body: { name } });
      await loadStore();
      setStoreForm(null);
      return `店舗名を「${name}」に変更しました。`;
    });
  }

  /** 自分の店舗を削除する。店舗アカウントも消えるので、そのままログアウトする。 */
  function deleteStore() {
    void run(async () => {
      await api('/api/admin/store', { method: 'DELETE' });
      logout();
      navigate('/admin/login', { replace: true });
      return '';
    });
  }

  // ---- seats ----
  function startAdd() {
    const type: SeatType = 'COUNTER';
    setEditing(NEW_ID);
    setDraft({ type, code: nextCode(seats, type), capacity: 2, ...nextPosition(seats, width) });
    setConfirmDelete(false);
    setNotice('');
  }

  function startEdit(seat: Seat) {
    setEditing(seat.id);
    setDraft({ code: seat.code, type: seat.type, capacity: seat.capacity ?? 2, x: seat.x, y: seat.y });
    setConfirmDelete(false);
    setNotice('');
  }

  function cancel() {
    setEditing(null);
    setDraft(null);
    setConfirmDelete(false);
  }

  function move(dx: number, dy: number) {
    setDraft((d) => (d ? { ...d, x: clamp(d.x + dx), y: clamp(d.y + dy) } : d));
  }

  function saveSeat(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    const body = { ...draft, code: draft.code.trim().toUpperCase(), capacity: draft.type === 'TERRACE' ? draft.capacity : null };
    void run(async () => {
      if (editing === NEW_ID) {
        await api('/api/admin/seats', { method: 'POST', body });
      } else {
        await api(`/api/admin/seats/${editing}`, { method: 'PATCH', body });
      }
      await loadSeats();
      cancel();
      return editing === NEW_ID ? `${body.code} を追加しました。` : `${body.code} を保存しました。`;
    });
  }

  function deleteSeat() {
    const code = editingSeat?.code ?? '';
    void run(async () => {
      await api(`/api/admin/seats/${editing}`, { method: 'DELETE' });
      await loadSeats();
      cancel();
      return `${code} を削除しました。`;
    });
  }

  // ---- floor plan ----
  function startArrange() {
    cancel();
    setArranging(true);
    setNotice('');
  }

  function saveLayout(layout: Layout) {
    void run(async () => {
      await api('/api/admin/store/layout', { method: 'PUT', body: layout });
      await Promise.all([loadStore(), loadSeats()]);
      setArranging(false);
      return '座席の配置を保存しました。お客様と店員の座席マップにもすぐ反映されます。';
    });
  }

  const editingSeat = seats.find((s) => s.id === editing) ?? null;
  const inUse = seats.filter((s) => s.state !== 'VACANT').length;

  // The map previews the draft: the edited seat moves live, and a new seat appears where it will go.
  const preview = useMemo<Seat[]>(() => {
    if (!draft || !editing) return seats;
    const draftSeat = { ...draft, code: draft.code || '?', capacity: draft.type === 'TERRACE' ? draft.capacity : null };
    if (editing === NEW_ID) return [...seats, { id: NEW_ID, storeId, state: 'VACANT', ...draftSeat }];
    return seats.map((s) => (s.id === editing ? { ...s, ...draftSeat } : s));
  }, [seats, draft, editing, storeId]);

  return (
    <>
      {error ? (
        <p className="banner error" role="alert">
          {error} <button className="link" onClick={() => setError('')}>閉じる</button>
        </p>
      ) : null}
      {notice ? (
        <p className="banner" role="status">
          {notice}
        </p>
      ) : null}

      <section className="card">
        <div className="row between">
          <h2>{store?.name ?? ''}</h2>
          <span className="tag">席 {seats.length}</span>
        </div>
        {storeForm ? (
          <form className="row inline-form" onSubmit={submitStore}>
            <input
              aria-label="店舗名"
              placeholder="例: タリーズ新宿店"
              required
              maxLength={40}
              autoFocus
              value={storeForm.name}
              onChange={(e) => setStoreForm({ ...storeForm, name: e.target.value })}
            />
            <button className="btn primary" type="submit" disabled={busy}>
              変更
            </button>
            <button className="btn" type="button" onClick={() => setStoreForm(null)}>
              やめる
            </button>
          </form>
        ) : (
          <div className="row actions">
            {store ? (
              <>
                <button className="link" onClick={() => setStoreForm({ name: store.name })}>
                  店舗名を変更
                </button>
                <button className="link danger-link" onClick={() => setStoreDeleteName('')} disabled={busy}>
                  この店舗を削除
                </button>
              </>
            ) : null}
          </div>
        )}
        {store && storeDeleteName !== null ? (
          <div className="confirm">
            <p>
              「{store.name}」を削除すると、登録されている席 {seats.length} 席・座席QR・店舗Wi-Fiと、この店舗アカウント（ID {store.loginId}）も一緒に削除され、元に戻せません。お客さまの利用履歴とスタンプは残ります。
            </p>
            {inUse > 0 ? <p className="error">利用中・離席中の席が {inUse} 席あります。全員の利用が終わるまで削除できません。</p> : null}
            <label>
              確認のため店舗名を入力してください
              <input
                aria-label="削除する店舗名"
                placeholder={store.name}
                autoFocus
                value={storeDeleteName}
                onChange={(e) => setStoreDeleteName(e.target.value)}
              />
            </label>
            <div className="row">
              <button type="button" className="btn grow" onClick={() => setStoreDeleteName(null)}>
                やめる
              </button>
              <button
                type="button"
                className="btn danger grow"
                onClick={deleteStore}
                disabled={busy || inUse > 0 || storeDeleteName.trim() !== store.name}
              >
                店舗を削除する
              </button>
            </div>
          </div>
        ) : null}
      </section>

      {store ? (
        <section className="card">
          <div className="row between">
            <h3>座席配置</h3>
            {!editing && !arranging ? (
              <div className="row">
                {seats.length ? (
                  <button className="btn" onClick={startArrange}>
                    配置を編集
                  </button>
                ) : null}
                <button className="btn primary" onClick={startAdd}>
                  ＋ 席を追加
                </button>
              </div>
            ) : null}
          </div>
          {arranging ? (
            <FloorEditor seats={seats} width={width} height={height ?? 640} busy={busy} onSave={saveLayout} onCancel={() => setArranging(false)} />
          ) : (
            <>
              <p className="muted small">
                席をタップすると番号・種類を編集できます。位置は「配置を編集」でドラッグして動かせます。利用中・離席中の席も番号や位置は変更できますが、削除は空席のときだけです。
              </p>
              <SeatMap
                seats={preview}
                width={width}
                height={height}
                mySeatId={null}
                selectable={() => !busy}
                onSelect={(seat) => (seat.id === NEW_ID ? undefined : startEdit(seat))}
                seatClass={(seat) => (seat.id === editing ? 'seat-editing' : '')}
              />
            </>
          )}

          {draft && editing ? (
            <form className="form seat-editor" onSubmit={saveSeat}>
              <h3>
                {editing === NEW_ID ? '席を追加' : `${editingSeat?.code} を編集`}
                {editingSeat ? <span className="tag">{SEAT_STATE_LABEL[editingSeat.state]}</span> : null}
              </h3>
              <div className="row">
                <label className="grow">
                  席番号
                  <input
                    required
                    maxLength={10}
                    pattern="[A-Za-z0-9\-]{1,10}"
                    title="英数字とハイフン（10文字まで）"
                    value={draft.code}
                    onChange={(e) => setDraft({ ...draft, code: e.target.value })}
                  />
                </label>
                <label className="grow">
                  種類
                  <select
                    value={draft.type}
                    onChange={(e) => {
                      const type = e.target.value as SeatType;
                      // A fresh seat's suggested code follows its type (C-xx / S-xx / T-xx).
                      const code = editing === NEW_ID && draft.code === nextCode(seats, draft.type) ? nextCode(seats, type) : draft.code;
                      setDraft({ ...draft, type, code });
                    }}
                  >
                    {(Object.keys(SEAT_TYPE_LABEL) as SeatType[]).map((t) => (
                      <option key={t} value={t}>
                        {SEAT_TYPE_LABEL[t]}
                      </option>
                    ))}
                  </select>
                </label>
                {draft.type === 'TERRACE' ? (
                  <label>
                    人数
                    <select
                      aria-label="テラス席の人数"
                      value={draft.capacity}
                      onChange={(e) => setDraft({ ...draft, capacity: Number(e.target.value) })}
                    >
                      {Array.from({ length: MAX_TERRACE_CAPACITY }, (_, i) => i + 1).map((n) => (
                        <option key={n} value={n}>
                          {n}名
                        </option>
                      ))}
                    </select>
                  </label>
                ) : null}
              </div>
              <div className="row position">
                <label>
                  横 (x)
                  <input type="number" min={0} max={2000} required value={draft.x} onChange={(e) => setDraft({ ...draft, x: clamp(Number(e.target.value)) })} />
                </label>
                <label>
                  縦 (y)
                  <input type="number" min={0} max={2000} required value={draft.y} onChange={(e) => setDraft({ ...draft, y: clamp(Number(e.target.value)) })} />
                </label>
                <div className="nudge" aria-label="位置を動かす">
                  <button type="button" className="btn" onClick={() => move(0, -STEP)} aria-label="上へ">↑</button>
                  <button type="button" className="btn" onClick={() => move(-STEP, 0)} aria-label="左へ">←</button>
                  <button type="button" className="btn" onClick={() => move(STEP, 0)} aria-label="右へ">→</button>
                  <button type="button" className="btn" onClick={() => move(0, STEP)} aria-label="下へ">↓</button>
                </div>
              </div>
              <div className="row">
                <button className="btn grow" type="button" onClick={cancel}>
                  やめる
                </button>
                <button className="btn primary grow" type="submit" disabled={busy}>
                  {editing === NEW_ID ? '追加する' : '保存する'}
                </button>
              </div>
              {editingSeat ? (
                confirmDelete ? (
                  <div className="confirm">
                    <p>
                      {editingSeat.code} を削除しますか？過去の利用履歴は残ります。
                    </p>
                    <div className="row">
                      <button type="button" className="btn grow" onClick={() => setConfirmDelete(false)}>
                        やめる
                      </button>
                      <button type="button" className="btn danger grow" onClick={deleteSeat} disabled={busy}>
                        削除する
                      </button>
                    </div>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="link danger-link"
                    onClick={() => setConfirmDelete(true)}
                    disabled={editingSeat.state !== 'VACANT'}
                  >
                    {editingSeat.state === 'VACANT' ? 'この席を削除' : '利用中・離席中のため削除できません'}
                  </button>
                )
              ) : null}
            </form>
          ) : null}
        </section>
      ) : null}

      {store ? <AccountCard loginId={store.loginId} /> : null}
    </>
  );
}
