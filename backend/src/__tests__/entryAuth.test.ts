import { describe, expect, it } from 'vitest';
import { EntryMethod } from '@prisma/client';
import {
  QrAuthenticator,
  checkEntry,
  createStoreQrToken,
  isOnStoreNetwork,
  isValidNetwork,
  isWithinEntryHours,
  verifyEntry,
} from '../entryAuth.js';

const secret = 'test-secret';
const qr = new QrAuthenticator(secret);
const ctx = { storeId: 'default-store' };

describe('QR entry authentication', () => {
  it('accepts a signed token for the same store', async () => {
    const token = createStoreQrToken('default-store', secret);
    expect(await qr.verify(token, ctx)).toBe(true);
  });

  it('rejects any bare "store:" prefix', async () => {
    expect(await qr.verify('store:', ctx)).toBe(false);
    expect(await qr.verify('store:default-store', ctx)).toBe(false);
    expect(await qr.verify('store:anything', ctx)).toBe(false);
  });

  it('rejects a valid token for a different store', async () => {
    const token = createStoreQrToken('other-store', secret);
    expect(await qr.verify(token, ctx)).toBe(false);
  });

  it('rejects a token signed with another secret', async () => {
    const token = createStoreQrToken('default-store', 'wrong-secret');
    expect(await qr.verify(token, ctx)).toBe(false);
  });

  it('rejects tampered or malformed signatures', async () => {
    const token = createStoreQrToken('default-store', secret);
    const flipped = token.slice(0, -1) + (token.endsWith('0') ? '1' : '0');
    expect(await qr.verify(flipped, ctx)).toBe(false);
    expect(await qr.verify(`${token}:extra`, ctx)).toBe(false);
    expect(await qr.verify('store:default-store:abc', ctx)).toBe(false);
  });

  it('verifyEntry routes QR tokens through store validation', async () => {
    expect(await verifyEntry(EntryMethod.QR, createStoreQrToken('default-store'), ctx)).toBe(true);
    expect(await verifyEntry(EntryMethod.QR, 'store:default-store', ctx)).toBe(false);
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
  const token = createStoreQrToken('default-store');
  const base = { method: EntryMethod.QR, token, store, clientIp: '203.0.113.5', now: noon };

  it('passes with a valid QR, within hours, on the store Wi-Fi', async () => {
    expect(await checkEntry(base)).toBe('ok');
  });

  it('reports why check-in was refused', async () => {
    expect(await checkEntry({ ...base, token: 'store:default-store' })).toBe('invalid');
    expect(await checkEntry({ ...base, now: new Date('2026-12-14T23:00:00+09:00') })).toBe('outside_hours');
    expect(await checkEntry({ ...base, store: { ...store, entryNetworks: '' } })).toBe('wifi_not_configured');
    expect(await checkEntry({ ...base, clientIp: '192.0.2.1' })).toBe('not_on_store_wifi');
  });
});
