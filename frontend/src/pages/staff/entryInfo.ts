/** GET /api/staff/stores/:id/entry-qr と PUT /api/admin/stores/:id/entry-settings の応答 */
export type EntryInfo = {
  storeId: string;
  token?: string;
  entryOpenTime: string | null;
  entryCloseTime: string | null;
  entryNetworks: string[];
  clientIp: string | null;
  clientOnStoreNetwork: boolean;
};

export function formatEntryHours(info: Pick<EntryInfo, 'entryOpenTime' | 'entryCloseTime'>): string {
  if (!info.entryOpenTime || !info.entryCloseTime || info.entryOpenTime === info.entryCloseTime) return '終日';
  const overnight = info.entryCloseTime < info.entryOpenTime;
  return `${info.entryOpenTime}〜${overnight ? '翌' : ''}${info.entryCloseTime}`;
}
