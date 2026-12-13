import { describe, expect, it } from 'vitest';
import { EntryMethod } from '@prisma/client';
import { QrAuthenticator, createStoreQrToken, verifyEntry } from '../entryAuth.js';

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
