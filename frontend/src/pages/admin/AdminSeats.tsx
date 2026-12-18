import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { api } from '../../api';
import { useSeatSocket } from '../../useSeatSocket';
import type { Seat, SeatType, Store } from '../../types';
import { SEAT_STATE_LABEL, SEAT_TYPE_LABEL } from '../../types';
import { SeatMap } from '../SeatMap';
import { FloorEditor, type Layout } from './FloorEditor';
import { StorePicker } from '../staff/StorePicker';

const STORE_KEY = 'seatly.staffStore';
const NEW_ID = '__new__';
const STEP = 10;
const SEAT_SIZE = 44;

type Draft = { code: string; type: SeatType; x: number; y: number };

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

export function AdminSeats() {
  const [stores, setStores] = useState<Store[]>([]);
  const [storeId, setStoreIdState] = useState(() => localStorage.getItem(STORE_KEY) ?? '');
  const [seats, setSeats] = useState<Seat[]>([]);
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [storeForm, setStoreForm] = useState<{ mode: 'add' | 'rename'; name: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  /** 店舗削除の確認欄に入力した店舗名（null なら確認欄を閉じている） */
  const [storeDeleteName, setStoreDeleteName] = useState<string | null>(null);
  const [arranging, setArranging] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const store = stores.find((s) => s.id === storeId);
  const width = store?.layoutJson.width ?? 360;
  const height = store?.layoutJson.height;

  const loadStores = useCallback(async (select?: string) => {
    const items = await api<Store[]>('/api/stores');
    setStores(items);
    setStoreIdState((prev) => {
      const next = select ?? (items.some((s) => s.id === prev) ? prev : (items[0]?.id ?? ''));
      localStorage.setItem(STORE_KEY, next);
      return next;
    });
  }, []);

  const loadSeats = useCallback(async () => {
    if (!storeId) return setSeats([]);
    const items = await api<Seat[]>(`/api/stores/${storeId}/seats`);
    setSeats(items.sort((a, b) => a.code.localeCompare(b.code)));
  }, [storeId]);

  useEffect(() => {
    loadStores().catch((err: Error) => setError(err.message));
  }, [loadStores]);

  useEffect(() => {
    setEditing(null);
    setDraft(null);
    setArranging(false);
    loadSeats().catch((err: Error) => setError(err.message));
  }, [loadSeats]);

  // Keep seat colours current so the admin can see which seats are free to delete.
  useSeatSocket({
    onSeatUpdated: (seatId, state) => setSeats((prev) => prev.map((s) => (s.id === seatId ? { ...s, state } : s))),
    onReconnect: () => void loadSeats(),
  });

  function setStoreId(id: string) {
    localStorage.setItem(STORE_KEY, id);
    setStoreIdState(id);
    setNotice('');
    setStoreForm(null);
    setStoreDeleteName(null);
  }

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
      if (storeForm.mode === 'add') {
        const created = await api<{ id: string }>('/api/admin/stores', { method: 'POST', body: { name } });
        await loadStores(created.id);
        setStoreForm(null);
        return `「${name}」を追加しました。入店設定で受付時間と店舗Wi-Fiを登録してください。`;
      }
      await api(`/api/admin/stores/${storeId}`, { method: 'PATCH', body: { name } });
      await loadStores();
      setStoreForm(null);
      return `店舗名を「${name}」に変更しました。`;
    });
  }

  function deleteStore() {
    const name = store?.name ?? '';
    void run(async () => {
      await api(`/api/admin/stores/${storeId}`, { method: 'DELETE' });
      setStoreDeleteName(null);
      await loadStores();
      return `「${name}」を削除しました。`;
    });
  }

  // ---- seats ----
  function startAdd() {
    const type: SeatType = 'COUNTER';
    setEditing(NEW_ID);
    setDraft({ type, code: nextCode(seats, type), ...nextPosition(seats, width) });
    setConfirmDelete(false);
    setNotice('');
  }

  function startEdit(seat: Seat) {
    setEditing(seat.id);
    setDraft({ code: seat.code, type: seat.type, x: seat.x, y: seat.y });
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
    const body = { ...draft, code: draft.code.trim().toUpperCase() };
    void run(async () => {
      if (editing === NEW_ID) {
        await api(`/api/admin/stores/${storeId}/seats`, { method: 'POST', body });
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
      await api(`/api/admin/stores/${storeId}/layout`, { method: 'PUT', body: layout });
      await Promise.all([loadStores(), loadSeats()]);
      setArranging(false);
      return '座席の配置を保存しました。お客様と店員の座席マップにもすぐ反映されます。';
    });
  }

  const editingSeat = seats.find((s) => s.id === editing) ?? null;
  const inUse = seats.filter((s) => s.state !== 'VACANT').length;

  // The map previews the draft: the edited seat moves live, and a new seat appears where it will go.
  const preview = useMemo<Seat[]>(() => {
    if (!draft || !editing) return seats;
    const draftSeat = { ...draft, code: draft.code || '?' };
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
          {stores.length ? <StorePicker stores={stores} storeId={storeId} onChange={setStoreId} /> : <h2>店舗がありません</h2>}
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
              {storeForm.mode === 'add' ? '追加' : '変更'}
            </button>
            <button className="btn" type="button" onClick={() => setStoreForm(null)}>
              やめる
            </button>
          </form>
        ) : (
          <div className="row actions">
            {store ? (
              <button className="link" onClick={() => setStoreForm({ mode: 'rename', name: store.name })}>
                店舗名を変更
              </button>
            ) : null}
            <button className="link" onClick={() => setStoreForm({ mode: 'add', name: '' })}>
              ＋ 店舗を追加
            </button>
            {store ? (
              <button className="link danger-link" onClick={() => setStoreDeleteName('')} disabled={busy}>
                この店舗を削除
              </button>
            ) : null}
          </div>
        )}
        {store && storeDeleteName !== null ? (
          <div className="confirm">
            <p>
              「{store.name}」を削除すると、登録されている席 {seats.length} 席と座席QRも一緒に削除され、元に戻せません。お客さまの利用履歴とスタンプは残ります。
            </p>
            {inUse > 0 ? (
              <p className="error">利用中・離席中の席が {inUse} 席あります。全員の利用が終わるまで削除できません。</p>
            ) : null}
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
    </>
  );
}
