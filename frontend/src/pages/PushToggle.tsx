import { useEffect, useState } from 'react';
import { ApiError } from '../api';
import { disablePush, enablePush, readPushState, type PushState } from '../push';

const HINT: Partial<Record<PushState, string>> = {
  'needs-install':
    'iPhoneでは、Safariの共有ボタン（□に↑）→「ホーム画面に追加」で追加したSeatlyを開き、ログインすると通知をオンにできます。',
  insecure: '通知は、https のアドレスで開いたときだけ使えます。',
  unsupported: 'このブラウザは通知に対応していません。',
  denied: '通知がブロックされています。端末の設定で、Seatly（またはこのブラウザ）の通知を許可してください。',
};

/** 画面を閉じていても残り時間のお知らせ・自動解放を受け取れるように、この端末の通知をオン/オフする。 */
export function PushToggle() {
  const [state, setState] = useState<PushState>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    readPushState()
      .then(setState)
      .catch(() => setState('off'));
  }, []);

  async function run(action: () => Promise<PushState>) {
    setBusy(true);
    setError('');
    try {
      setState(await action());
    } catch (err) {
      // ブラウザのエラー（英語）はそのまま見せない
      setError(err instanceof ApiError ? err.message : '通知の設定を変更できませんでした。端末の通知の設定を確認して、もう一度お試しください。');
      console.warn('push setting failed', err);
    } finally {
      setBusy(false);
    }
  }

  if (state === 'loading') return null;

  return (
    <section className="card push-card" aria-labelledby="push-title">
      <div className="row between">
        <h3 id="push-title">📱 スマホに通知</h3>
        {state === 'on' ? <span className="tag ok">オン</span> : null}
      </div>
      <p className="muted small">
        画面を閉じていても、利用終了・離席終了の10分前と5分前、お席の自動解放をお知らせします。
      </p>
      {HINT[state] ? <p className="small push-hint">{HINT[state]}</p> : null}
      {state === 'off' ? (
        <button className="btn primary" disabled={busy} onClick={() => void run(enablePush)}>
          {busy ? '設定中…' : '通知をオンにする'}
        </button>
      ) : null}
      {state === 'on' ? (
        <button
          className="link"
          disabled={busy}
          onClick={() =>
            void run(async () => {
              await disablePush();
              return 'off';
            })
          }
        >
          この端末の通知をオフにする
        </button>
      ) : null}
      {error ? (
        <p className="small error-text" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}
