import type { Store } from '../../types';

export function StorePicker({ stores, storeId, onChange }: { stores: Store[]; storeId: string; onChange: (id: string) => void }) {
  const store = stores.find((s) => s.id === storeId);
  if (stores.length <= 1) return <h2>{store?.name ?? ''}</h2>;
  return (
    <select value={storeId} onChange={(e) => onChange(e.target.value)} aria-label="店舗">
      {stores.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
        </option>
      ))}
    </select>
  );
}
