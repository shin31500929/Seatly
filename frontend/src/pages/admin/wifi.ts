/** GET /api/admin/wifi の1件 */
export type WifiNetwork = {
  id: string;
  name: string;
  addresses: string[];
  stores: { id: string; name: string }[];
  /** この端末が今このWi-Fiの回線から接続しているか */
  includesClient: boolean;
};

export type WifiList = { clientIp: string | null; networks: WifiNetwork[] };

export function splitAddresses(text: string): string[] {
  return text.split(/[\s,]+/).filter(Boolean);
}
