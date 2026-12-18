import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import { formatDate } from '../format';
import type { Rarity, StampAcquisition, StampDesign } from '../types';
import { RARITY_LABEL } from '../types';

const RARITY_ORDER: Rarity[] = ['ULTRA_RARE', 'RARE', 'COMMON'];

export function Stamps() {
  const [items, setItems] = useState<StampAcquisition[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<StampAcquisition[]>('/api/stamps/me')
      .then(setItems)
      .catch((err: Error) => setError(err.message));
  }, []);

  const collection = useMemo(() => {
    const map = new Map<string, { stamp: StampDesign; count: number; first: string }>();
    for (const a of items ?? []) {
      const entry = map.get(a.stamp.id);
      if (entry) {
        entry.count += 1;
        if (a.acquiredAt < entry.first) entry.first = a.acquiredAt;
      } else map.set(a.stamp.id, { stamp: a.stamp, count: 1, first: a.acquiredAt });
    }
    return [...map.values()].sort(
      (a, b) => RARITY_ORDER.indexOf(a.stamp.rarity) - RARITY_ORDER.indexOf(b.stamp.rarity),
    );
  }, [items]);

  if (error) return <p className="banner error">{error}</p>;
  if (!items) return <p className="muted">読み込み中…</p>;

  return (
    <>
      <section className="card">
        <div className="row between">
          <h2>スタンプコレクション</h2>
          <span className="tag">合計 {items.length}個</span>
        </div>
        {collection.length === 0 ? (
          <p className="muted">まだスタンプがありません。席の利用を「利用終了」で終えるとスタンプが1つもらえます（時間切れで自動解放された場合は付きません）。</p>
        ) : (
          <ul className="stamp-grid">
            {collection.map(({ stamp, count, first }) => (
              <li key={stamp.id}>
                <div className={`stamp rarity-${stamp.rarity.toLowerCase()}`}>
                  {stamp.imageEmoji}
                  {count > 1 ? <span className="count">×{count}</span> : null}
                </div>
                <strong>{stamp.title}</strong>
                <span className="muted small">
                  {RARITY_LABEL[stamp.rarity]}・{formatDate(first)}初獲得
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {items.length > 0 ? (
        <section className="card">
          <h3>獲得履歴</h3>
          <ul className="list">
            {items.slice(0, 20).map((a) => (
              <li key={a.id}>
                <span>
                  {a.stamp.imageEmoji} {a.stamp.title}
                </span>
                <span className="muted small">{formatDate(a.acquiredAt)}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

/** ゲストのスタンプタブ。スタンプ機能は表示せず、使えないことだけを伝える。 */
export function GuestStamps() {
  return (
    <section className="card">
      <h2>スタンプ</h2>
      <p className="muted">ゲストモードのため、スタンプ機能はご利用いただけません。</p>
    </section>
  );
}
