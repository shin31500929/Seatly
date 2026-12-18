import { createHmac, timingSafeEqual } from 'node:crypto';
import { BlockList, isIP } from 'node:net';
import { EntryMethod } from '@prisma/client';
import { config } from './config.js';

export interface EntryContext {
  storeId: string;
  /** 利用を始めようとしている席。席のQRコードはこの席でしか使えない。 */
  seatId: string;
}

export interface EntryAuthenticator {
  supports(method: EntryMethod): boolean;
  verify(token: string, context: EntryContext): Promise<boolean>;
}

const QR_PREFIX = 'seat';

function signSeatId(seatId: string, secret: string): string {
  return createHmac('sha256', secret).update(`${QR_PREFIX}:${seatId}`).digest('hex');
}

/**
 * 各席に貼るQRコードのトークン: `seat:<seatId>:<hmac>`。
 * 署名で席を1つに固定するので、推測したり別の席のQRを書き換えたりしたトークンは通らない。
 */
export function createSeatQrToken(seatId: string, secret = config.entryQrSecret): string {
  return `${QR_PREFIX}:${seatId}:${signSeatId(seatId, secret)}`;
}

/** 署名が正しければ席IDを返す（席が実在するか・どの店舗かは呼び出し側でDBを見る）。 */
export function seatIdFromQrToken(token: string, secret = config.entryQrSecret): string | null {
  const parts = token.split(':');
  if (parts.length !== 3) return null;
  const [prefix, seatId, signature] = parts;
  if (prefix !== QR_PREFIX || !seatId || !/^[0-9a-f]{64}$/.test(signature)) return null;
  const expected = Buffer.from(signSeatId(seatId, secret), 'hex');
  return timingSafeEqual(expected, Buffer.from(signature, 'hex')) ? seatId : null;
}

export class QrAuthenticator implements EntryAuthenticator {
  constructor(private readonly secret: string = config.entryQrSecret) {}

  supports(method: EntryMethod): boolean {
    return method === EntryMethod.QR;
  }

  async verify(token: string, context: EntryContext): Promise<boolean> {
    return seatIdFromQrToken(token, this.secret) === context.seatId;
  }
}

// 入店認証は当面QRのみ（席のQR + 店舗Wi-Fi接続中を checkEntry で確認する）。
// WIFI・GPS を entryMethod に指定したチェックインはすべて拒否する。
const authenticators: EntryAuthenticator[] = [new QrAuthenticator()];

export async function verifyEntry(
  method: EntryMethod,
  token: string,
  context: EntryContext,
): Promise<boolean> {
  const authenticator = authenticators.find((x) => x.supports(method));
  if (!authenticator) return false;
  return authenticator.verify(token, context);
}

// ---- 店舗ごとの入店条件（受付時間・店舗Wi-Fi） ----

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export function isValidTime(value: string): boolean {
  return TIME_RE.test(value);
}

function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

/** `now` がそのタイムゾーンで0時から何分か。 */
export function minutesOfDay(now: Date, timeZone = config.storeTimeZone): number {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const get = (type: string) => Number(parts.find((p) => p.type === type)!.value);
  return get('hour') * 60 + get('minute');
}

/**
 * 受付時間内か。開始・終了とも未設定なら終日受付。
 * 終了が開始より前（例 18:00〜02:00）は日付をまたぐ営業として扱う。
 */
export function isWithinEntryHours(
  open: string | null,
  close: string | null,
  now: Date,
  timeZone = config.storeTimeZone,
): boolean {
  if (!open || !close) return true;
  const start = toMinutes(open);
  const end = toMinutes(close);
  if (start === end) return true;
  const m = minutesOfDay(now, timeZone);
  return start < end ? m >= start && m < end : m >= start || m < end;
}

/** "203.0.113.5, 2001:db8::/48" のような文字列を個々のアドレス/CIDRに分ける。 */
export function splitNetworks(text: string): string[] {
  return text
    .split(/[\s,]+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

export function normalizeIp(ip: string): string {
  // IPv4射影アドレス（::ffff:203.0.113.5）は IPv4 として扱う
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  return mapped ? mapped[1] : ip;
}

/** 1件のアドレス/CIDRが正しい書式か。 */
export function isValidNetwork(entry: string): boolean {
  const [addr, prefix, ...rest] = entry.split('/');
  if (rest.length) return false;
  const family = isIP(addr);
  if (!family) return false;
  if (prefix === undefined) return true;
  if (!/^\d{1,3}$/.test(prefix)) return false;
  return Number(prefix) <= (family === 4 ? 32 : 128);
}

/** 接続元IPが店舗Wi-Fiとして登録されたアドレス/CIDRに含まれるか。 */
export function isOnStoreNetwork(clientIp: string | undefined, networks: string[]): boolean {
  if (!clientIp) return false;
  const ip = normalizeIp(clientIp);
  const family = isIP(ip);
  if (!family) return false;
  const list = new BlockList();
  for (const entry of networks) {
    if (!isValidNetwork(entry)) continue;
    const [addr, prefix] = entry.split('/');
    const type = isIP(addr) === 4 ? 'ipv4' : 'ipv6';
    if (prefix === undefined) list.addAddress(addr, type);
    else list.addSubnet(addr, Number(prefix), type);
  }
  return list.check(ip, family === 4 ? 'ipv4' : 'ipv6');
}

/** 店舗に紐づく店舗Wi-Fiの接続元アドレスをまとめる。 */
export function storeEntrySettings(store: {
  id: string;
  entryOpenTime: string | null;
  entryCloseTime: string | null;
  wifiNetworks: { addresses: string }[];
}): StoreEntrySettings {
  return {
    id: store.id,
    entryOpenTime: store.entryOpenTime,
    entryCloseTime: store.entryCloseTime,
    entryNetworks: store.wifiNetworks.map((w) => w.addresses).join(','),
  };
}

export interface StoreEntrySettings {
  id: string;
  entryOpenTime: string | null;
  entryCloseTime: string | null;
  entryNetworks: string;
}

export type EntryResult = 'ok' | 'invalid' | 'outside_hours' | 'wifi_not_configured' | 'not_on_store_wifi';

/** チェックイン可否: その席のQR + 受付時間内 + 店舗Wi-Fiから接続中。 */
export async function checkEntry(input: {
  method: EntryMethod;
  token: string;
  seatId: string;
  store: StoreEntrySettings;
  clientIp: string | undefined;
  now?: Date;
}): Promise<EntryResult> {
  if (!(await verifyEntry(input.method, input.token, { storeId: input.store.id, seatId: input.seatId }))) return 'invalid';
  if (!isWithinEntryHours(input.store.entryOpenTime, input.store.entryCloseTime, input.now ?? new Date())) {
    return 'outside_hours';
  }
  return checkStoreWifi(input.store, input.clientIp);
}

/** 店舗Wi-Fiから接続しているか（席の確保・延長のときに確認する）。 */
export function checkStoreWifi(
  store: Pick<StoreEntrySettings, 'entryNetworks'>,
  clientIp: string | undefined,
): 'ok' | 'wifi_not_configured' | 'not_on_store_wifi' {
  const networks = splitNetworks(store.entryNetworks);
  if (!networks.length) return 'wifi_not_configured';
  if (!isOnStoreNetwork(clientIp, networks)) return 'not_on_store_wifi';
  return 'ok';
}
