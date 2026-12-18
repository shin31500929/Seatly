import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
import { getEntryToken } from './entryToken';

export type EntryResult = 'ok' | 'invalid' | 'outside_hours' | 'wifi_not_configured' | 'not_on_store_wifi';

export type EntryCheck =
  | { status: 'no-qr' }
  | { status: 'checking' }
  | { status: 'error'; message: string }
  | {
      status: 'done';
      result: EntryResult;
      storeId?: string;
      storeName?: string;
      entryOpenTime?: string | null;
      entryCloseTime?: string | null;
    };

/**
 * 店内QRを読み取ったら、サーバーに「この端末が店舗Wi-Fiから接続しているか」を問い合わせる。
 * OKのときだけ席を選べる。Wi-Fiに切り替えて画面に戻ってきたときは自動で再確認する。
 */
export function useEntryCheck(enabled: boolean) {
  const [check, setCheck] = useState<EntryCheck>(() => (getEntryToken() ? { status: 'checking' } : { status: 'no-qr' }));

  const recheck = useCallback(async () => {
    const entryToken = getEntryToken();
    if (!entryToken) {
      setCheck({ status: 'no-qr' });
      return;
    }
    setCheck({ status: 'checking' });
    try {
      const res = await api<Omit<Extract<EntryCheck, { status: 'done' }>, 'status'>>('/api/entry/verify', {
        method: 'POST',
        body: { entryToken },
      });
      setCheck({ status: 'done', ...res });
    } catch (err) {
      setCheck({ status: 'error', message: (err as Error).message });
    }
  }, []);

  useEffect(() => {
    if (enabled) void recheck();
  }, [enabled, recheck]);

  const ok = check.status === 'done' && check.result === 'ok';
  useEffect(() => {
    if (!enabled || ok) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') void recheck();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onVisible);
    };
  }, [enabled, ok, recheck]);

  return { check, ok, recheck };
}
