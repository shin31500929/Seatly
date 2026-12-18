import { describe, expect, it } from 'vitest';
import { EntryMethod } from '@prisma/client';
import {
  QrAuthenticator,
  checkEntry,
  createSeatQrToken,
  seatIdFromQrToken,
  isOnStoreNetwork,
  isValidNetwork,
  isWithinEntryHours,
  verifyEntry,
} from '../entryAuth.js';

const secret = 'test-secret';
const qr = new QrAuthenticator(secret);
const ctx = { storeId: 'default-store', seatId: 'seat-1' };

describe('seat QR entry authentication', () => {
  it('accepts a signed token for the seat being claimed', async () => {
    const token = createSeatQrToken('seat-1', secret);
    expect(token).toMatch(/^seat:seat-1:[0-9a-f]{64}$/);
    expect(await qr.verify(token, ctx)).toBe(true);
    expect(seatIdFromQrToken(token, secret)).toBe('seat-1');
  });

  it("rejects another seat's QR, even in the same store", async () => {
    const token = createSeatQrToken('seat-2', secret);
    expect(await qr.verify(token, ctx)).toBe(false);
  });

  it('rejects old store-wide QR codes and bare prefixes', async () => {
    expect(await qr.verify('store:default-store:' + 'a'.repeat(64), ctx)).toBe(false);
    expect(await qr.verify('seat:', ctx)).toBe(false);
    expect(await qr.verify('seat:seat-1', ctx)).toBe(false);
  });

  it('rejects a token signed with another secret', async () => {
    const token = createSeatQrToken('seat-1', 'wrong-secret');
    expect(await qr.verify(token, ctx)).toBe(false);
    expect(seatIdFromQrToken(token, secret)).toBeNull();
  });

  it('rejects tampered or malformed signatures', async () => {
    const token = createSeatQrToken('seat-1', secret);
    const flipped = token.slice(0, -1) + (token.endsWith('0') ? '1' : '0');
    expect(await qr.verify(flipped, ctx)).toBe(false);
    expect(await qr.verify(`${token}:extra`, ctx)).toBe(false);
    expect(await qr.verify('seat:seat-1:abc', ctx)).toBe(false);
  });

  it('verifyEntry routes QR tokens through seat validation', async () => {
    expect(await verifyEntry(EntryMethod.QR, createSeatQrToken('seat-1'), ctx)).toBe(true);
    expect(await verifyEntry(EntryMethod.QR, 'seat:seat-1', ctx)).toBe(false);
  });
});

describe('Wi-Fi / GPS entry methods', () => {
  it('are rejected (QR only)', async () => {
    expect(await verifyEntry(EntryMethod.WIFI, 'anything', ctx)).toBe(false);
    expect(await verifyEntry(EntryMethod.GPS, 'anything', ctx)).toBe(false);
  });
});

describe('store entry hours (Asia/Tokyo)', () => {
  const jst = (hhmm: string) => new Date(`2026-12-14T${hhmm}:00+09:00`);

  it('accepts all day when no hours are set', () => {
    expect(isWithinEntryHours(null, null, jst('03:00'), 'Asia/Tokyo')).toBe(true);
  });

  it('accepts from opening time up to (not including) closing time', () => {
    expect(isWithinEntryHours('07:00', '22:00', jst('06:59'), 'Asia/Tokyo')).toBe(false);
    expect(isWithinEntryHours('07:00', '22:00', jst('07:00'), 'Asia/Tokyo')).toBe(true);
    expect(isWithinEntryHours('07:00', '22:00', jst('21:59'), 'Asia/Tokyo')).toBe(true);
    expect(isWithinEntryHours('07:00', '22:00', jst('22:00'), 'Asia/Tokyo')).toBe(false);
  });

  it('handles hours that run past midnight', () => {
    expect(isWithinEntryHours('18:00', '02:00', jst('23:30'), 'Asia/Tokyo')).toBe(true);
    expect(isWithinEntryHours('18:00', '02:00', jst('01:59'), 'Asia/Tokyo')).toBe(true);
    expect(isWithinEntryHours('18:00', '02:00', jst('02:00'), 'Asia/Tokyo')).toBe(false);
    expect(isWithinEntryHours('18:00', '02:00', jst('12:00'), 'Asia/Tokyo')).toBe(false);
  });
});

describe('store Wi-Fi network check', () => {
  const nets = ['203.0.113.5', '198.51.100.0/24', '2001:db8:1::/48'];

  it('matches exact addresses, IPv4 ranges and IPv6 prefixes', () => {
    expect(isOnStoreNetwork('203.0.113.5', nets)).toBe(true);
    expect(isOnStoreNetwork('::ffff:203.0.113.5', nets)).toBe(true);
    expect(isOnStoreNetwork('198.51.100.77', nets)).toBe(true);
    expect(isOnStoreNetwork('2001:db8:1:42::9', nets)).toBe(true);
  });

  it('rejects other addresses (e.g. mobile data)', () => {
    expect(isOnStoreNetwork('203.0.113.6', nets)).toBe(false);
    expect(isOnStoreNetwork('2001:db8:2::1', nets)).toBe(false);
    expect(isOnStoreNetwork(undefined, nets)).toBe(false);
    expect(isOnStoreNetwork('203.0.113.5', [])).toBe(false);
  });

  it('validates addresses and CIDRs', () => {
    expect(isValidNetwork('203.0.113.5')).toBe(true);
    expect(isValidNetwork('10.0.0.0/8')).toBe(true);
    expect(isValidNetwork('2001:db8::/32')).toBe(true);
    expect(isValidNetwork('10.0.0.0/33')).toBe(false);
    expect(isValidNetwork('example.com')).toBe(false);
    expect(isValidNetwork('1.2.3.4/8/1')).toBe(false);
  });
});

describe('checkEntry', () => {
  const store = { id: 'default-store', entryOpenTime: '07:00', entryCloseTime: '22:00', entryNetworks: '203.0.113.5' };
  const noon = new Date('2026-12-14T12:00:00+09:00');
  const token = createSeatQrToken('seat-1');
  const base = { method: EntryMethod.QR, token, seatId: 'seat-1', store, clientIp: '203.0.113.5', now: noon };

  it('passes with a valid QR, within hours, on the store Wi-Fi', async () => {
    expect(await checkEntry(base)).toBe('ok');
  });

  it('reports why check-in was refused', async () => {
    expect(await checkEntry({ ...base, token: 'seat:seat-1' })).toBe('invalid');
    expect(await checkEntry({ ...base, seatId: 'seat-2' })).toBe('invalid');
    expect(await checkEntry({ ...base, now: new Date('2026-12-14T23:00:00+09:00') })).toBe('outside_hours');
    expect(await checkEntry({ ...base, store: { ...store, entryNetworks: '' } })).toBe('wifi_not_configured');
    expect(await checkEntry({ ...base, clientIp: '192.0.2.1' })).toBe('not_on_store_wifi');
  });
});
