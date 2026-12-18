import type { SeatType } from '../../types';

/** GET /api/staff/stores/:id/entry-qr と PUT /api/admin/stores/:id/entry-settings の応答 */
export type EntryInfo = {
  storeId: string;
  /** GET /api/admin/stores/:id/seat-qr only: one QR token per seat */
  seats?: { id: string; code: string; type: SeatType; token: string }[];
  entryOpenTime: string | null;
  entryCloseTime: string | null;
  /** この店舗で使う店舗Wi-Fi */
  wifiNetworks: { id: string; name: string }[];
  clientIp: string | null;
  /** この端末が今接続している店舗Wi-Fi（選択中のもののうち） */
  clientWifiName: string | null;
};

export function formatEntryHours(info: Pick<EntryInfo, 'entryOpenTime' | 'entryCloseTime'>): string {
  if (!info.entryOpenTime || !info.entryCloseTime || info.entryOpenTime === info.entryCloseTime) return '終日';
  const overnight = info.entryCloseTime < info.entryOpenTime;
  return `${info.entryOpenTime}〜${overnight ? '翌' : ''}${info.entryCloseTime}`;
}
