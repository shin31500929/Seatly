import { useCallback, useEffect, useState } from 'react';
import { api } from '../api';
import type { Store } from '../types';

/** 店員画面で選んでいる店舗（この端末が担当する店舗） */
export const STAFF_STORE_KEY = 'seatly.staffStore';
/** 管理者コンソールで選んでいる店舗（店員画面とは別に覚える） */
export const ADMIN_STORE_KEY = 'seatly.adminStore';

/** Loads the store list and remembers (under `key`) which store is selected on this device. */
export function useStoreSelection(key: string) {
  const [stores, setStores] = useState<Store[]>([]);
  const [storeId, setStoreIdState] = useState(() => localStorage.getItem(key) ?? '');
  const [error, setError] = useState('');

  const reload = useCallback(() => {
    api<Store[]>('/api/stores')
      .then((items) => {
        setStores(items);
        setStoreIdState((prev) => (items.some((s) => s.id === prev) ? prev : (items[0]?.id ?? '')));
      })
      .catch((err: Error) => setError(err.message));
  }, []);

  useEffect(reload, [reload]);

  function setStoreId(id: string) {
    localStorage.setItem(key, id);
    setStoreIdState(id);
  }

  return { stores, store: stores.find((s) => s.id === storeId), storeId, setStoreId, error, reload };
}
