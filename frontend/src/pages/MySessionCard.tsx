import { useState } from 'react';
import { api } from '../api';
import { formatDuration, formatTime } from '../format';
import { useNow } from '../useNow';
import type { CurrentSession, Session, StampDesign } from '../types';
import { sessionSeats } from '../types';

type Props = {
  current: CurrentSession & { session: Session };
  onChanged: () => void;
  onEnded: (stamp: StampDesign | null) => void;
};

export function MySessionCard({ current, onChanged, onEnded }: Props) {
  const { session, limits } = current;
  const now = useNow(1000);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [confirmEnd, setConfirmEnd] = useState(false);

  const usageLeft = new Date(session.startedAt).getTime() + (limits.usageMinutes + session.extendedMinutes) * 60000 - now;
  // 残り時間が延長受付に入ったら、着席中なら1回だけ延長できる（店舗Wi-Fi接続はサーバーで確認）
  const canExtend =
    session.extensionCount < limits.maxExtensions && usageLeft > 0 && usageLeft <= limits.extendWindowMinutes * 60000;
  const away = session.state === 'AWAY' && session.awayStartedAt;
  const awayLeft = away ? new Date(session.awayStartedAt!).getTime() + limits.awayMinutes * 60000 - now : 0;

  async function act(path: 'leave' | 'return' | 'end' | 'extend') {
    setBusy(true);
    setError('');
    try {
      const res = await api<Session & { stamp?: StampDesign | null }>(`/api/sessions/${session.id}/${path}`, { method: 'POST' });
      if (path === 'end') onEnded(res.stamp ?? null);
      else onChanged();
    } catch (err) {
      setError((err as Error).message);
      onChanged();
    } finally {
      setBusy(false);
      setConfirmEnd(false);
    }
  }

  return (
    <section className={`card my-session ${away ? 'is-away' : ''}`} aria-live="polite">
      <div className="row between">
        <div>
          <p className="muted">ご利用中の席</p>
          <h2 className="seat-code">{sessionSeats(session).map((s) => s.code).join('・')}</h2>
          <p className="muted">
            {session.store.name}・{session.peopleCount}名・{formatTime(session.startedAt)}から
          </p>
        </div>
        <span className={`tag ${away ? 'tag-away' : 'tag-active'}`}>{away ? '離席中' : '利用中'}</span>
      </div>

      {away ? (
        <Timer label="離席できる残り時間" ms={awayLeft} warnMs={10 * 60000} overLabel="離席時間を超えています。お早めにお戻りください" />
      ) : null}
      <Timer label="利用できる残り時間" ms={usageLeft} warnMs={10 * 60000} overLabel="利用時間を過ぎています。お席の解放をお願いします" />
      {session.extensionCount > 0 ? (
        <p className="muted small">利用時間を{formatMinutes(session.extendedMinutes)}延長済みです。</p>
      ) : null}

      {canExtend && !confirmEnd ? (
        <div className="extend-box">
          {away ? (
            <p className="small">延長するには、席に戻ってから操作してください。</p>
          ) : (
            <>
              <p className="small">
                利用時間を{formatMinutes(limits.extensionMinutes)}延長できます（{limits.maxExtensions}回まで）。
                <strong>延長する場合は、Wi-Fiに接続し、延長ボタンを押してください。</strong>
              </p>
              <button className="btn primary" onClick={() => act('extend')} disabled={busy}>
                {busy ? '処理中…' : `${formatMinutes(limits.extensionMinutes)}延長する`}
              </button>
            </>
          )}
        </div>
      ) : null}

      {error ? <p className="error" role="alert">{error}</p> : null}

      {confirmEnd ? (
        <div className="confirm">
          <p>利用を終了して席を解放しますか？</p>
          <div className="row">
            <button className="btn" onClick={() => setConfirmEnd(false)} disabled={busy}>
              戻る
            </button>
            <button className="btn danger grow" onClick={() => act('end')} disabled={busy}>
              {busy ? '処理中…' : '終了する'}
            </button>
          </div>
        </div>
      ) : (
        <div className="row">
          {away ? (
            <button className="btn primary grow" onClick={() => act('return')} disabled={busy}>
              席に戻りました
            </button>
          ) : (
            <button className="btn grow" onClick={() => act('leave')} disabled={busy}>
              一時離席する（最大{limits.awayMinutes}分）
            </button>
          )}
          <button className="btn danger" onClick={() => setConfirmEnd(true)} disabled={busy}>
            利用終了
          </button>
        </div>
      )}
    </section>
  );
}

function formatMinutes(minutes: number): string {
  return minutes % 60 === 0 ? `${minutes / 60}時間` : `${minutes}分`;
}

function Timer({ label, ms, warnMs, overLabel }: { label: string; ms: number; warnMs: number; overLabel: string }) {
  const state = ms <= 0 ? 'over' : ms <= warnMs ? 'warn' : 'ok';
  return (
    <div className={`timer timer-${state}`}>
      <span>{label}</span>
      <strong>{ms <= 0 ? '0:00' : formatDuration(ms)}</strong>
      {state === 'over' ? <p>{overLabel}</p> : null}
    </div>
  );
}
