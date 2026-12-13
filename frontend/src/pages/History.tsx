import { useEffect, useState } from 'react';
import { api } from '../api';
import { formatDate, formatMinutes, formatTime } from '../format';
import type { UsageHistory } from '../types';

export function History() {
  const [items, setItems] = useState<UsageHistory[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<UsageHistory[]>('/api/history/me')
      .then(setItems)
      .catch((err: Error) => setError(err.message));
  }, []);

  if (error) return <p className="banner error">{error}</p>;
  if (!items) return <p className="muted">読み込み中…</p>;

  const totalMs = items.reduce((sum, h) => sum + (new Date(h.endedAt).getTime() - new Date(h.startedAt).getTime()), 0);

  return (
    <section className="card">
      <div className="row between">
        <h2>利用履歴</h2>
        {items.length > 0 ? (
          <span className="tag">
            {items.length}回・計{formatMinutes(totalMs)}
          </span>
        ) : null}
      </div>
      {items.length === 0 ? (
        <p className="muted">まだ利用履歴がありません。</p>
      ) : (
        <ul className="list">
          {items.map((h) => (
            <li key={h.id}>
              <div>
                <strong>{formatDate(h.startedAt)}</strong> {h.storeName}
                <div className="muted small">
                  席 {h.seatCode}・{formatTime(h.startedAt)}〜{formatTime(h.endedAt)}
                </div>
              </div>
              <div className="right">
                {formatMinutes(new Date(h.endedAt).getTime() - new Date(h.startedAt).getTime())}
                {h.forced ? <div className="tag tag-away small">店員が解放</div> : null}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
