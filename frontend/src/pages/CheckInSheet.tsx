import { useState, type FormEvent } from 'react';
import { api } from '../api';
import { getEntryToken, saveEntryToken } from '../entryToken';
import type { Gender, Seat, Session } from '../types';
import { SEAT_TYPE_LABEL } from '../types';

const GENDERS: { value: Gender; label: string }[] = [
  { value: 'NO_ANSWER', label: '回答しない' },
  { value: 'FEMALE', label: '女性' },
  { value: 'MALE', label: '男性' },
  { value: 'OTHER', label: 'その他' },
];

type Props = {
  seat: Seat;
  storeId: string;
  usageMinutes: number;
  onClose: () => void;
  onStarted: (session: Session) => void;
};

export function CheckInSheet({ seat, storeId, usageMinutes, onClose, onStarted }: Props) {
  const [entryToken, setEntryToken] = useState(getEntryToken);
  const [peopleCount, setPeopleCount] = useState(seat.type === 'SOFA2' ? 2 : 1);
  const [gender, setGender] = useState<Gender>('NO_ANSWER');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const scanned = getEntryToken() !== '';

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const session = await api<Session>('/api/sessions/start', {
        method: 'POST',
        body: { storeId, seatId: seat.id, peopleCount, gender, entryMethod: 'QR', entryToken: entryToken.trim() },
      });
      saveEntryToken(entryToken.trim());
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

        <label>
          入店コード
          {scanned ? (
            <span className="ok-line">✓ 店内QRコードを読み取り済み</span>
          ) : (
            <>
              <input
                required
                value={entryToken}
                placeholder="店内のQRコードを読み取ってください"
                onChange={(e) => setEntryToken(e.target.value)}
              />
              {import.meta.env.DEV ? (
                <p className="muted">
                  開発用: バックエンドの <code>npm run prisma:seed</code> が出力する入店URLを開くと読み取り済みになります。
                </p>
              ) : null}
            </>
          )}
        </label>

        <label>
          人数
          <div className="stepper">
            <button type="button" className="btn" onClick={() => setPeopleCount((n) => Math.max(1, n - 1))} aria-label="減らす">
              −
            </button>
            <output>{peopleCount}名</output>
            <button type="button" className="btn" onClick={() => setPeopleCount((n) => Math.min(8, n + 1))} aria-label="増やす">
              ＋
            </button>
          </div>
        </label>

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
          <button type="submit" className="btn primary grow" disabled={busy || !entryToken.trim()}>
            {busy ? '処理中…' : 'この席で利用開始'}
          </button>
        </div>
      </form>
    </div>
  );
}
