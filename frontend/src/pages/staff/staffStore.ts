import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api';
import type { Store } from '../../types';

const KEY = 'seatly.staffStore';

/** Loads the store list and remembers which store this staff device is looking after. */
export function useStaffStore() {
  const [stores, setStores] = useState<Store[]>([]);
  const [storeId, setStoreIdState] = useState(() => localStorage.getItem(KEY) ?? '');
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
    localStorage.setItem(KEY, id);
    setStoreIdState(id);
  }

  return { stores, store: stores.find((s) => s.id === storeId), storeId, setStoreId, error, reload };
}
