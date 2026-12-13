import { createHmac, timingSafeEqual } from 'node:crypto';
import { EntryMethod } from '@prisma/client';
import { config } from './config.js';

export interface EntryContext {
  storeId: string;
}

export interface EntryAuthenticator {
  supports(method: EntryMethod): boolean;
  verify(token: string, context: EntryContext): Promise<boolean>;
}

const QR_PREFIX = 'store';

function signStoreId(storeId: string, secret: string): string {
  return createHmac('sha256', secret).update(`${QR_PREFIX}:${storeId}`).digest('hex');
}

/**
 * Builds the token printed as the in-store QR code: `store:<storeId>:<hmac>`.
 * The signature ties the token to one store, so a guessed or copied token
 * for another store is rejected.
 */
export function createStoreQrToken(storeId: string, secret = config.entryQrSecret): string {
  return `${QR_PREFIX}:${storeId}:${signStoreId(storeId, secret)}`;
}

export class QrAuthenticator implements EntryAuthenticator {
  constructor(private readonly secret: string = config.entryQrSecret) {}

  supports(method: EntryMethod): boolean {
    return method === EntryMethod.QR;
  }

  async verify(token: string, context: EntryContext): Promise<boolean> {
    const parts = token.split(':');
    if (parts.length !== 3) return false;
    const [prefix, storeId, signature] = parts;
    if (prefix !== QR_PREFIX || storeId !== context.storeId) return false;
    if (!/^[0-9a-f]{64}$/.test(signature)) return false;

    const expected = Buffer.from(signStoreId(storeId, this.secret), 'hex');
    return timingSafeEqual(expected, Buffer.from(signature, 'hex'));
  }
}

class FutureAuthenticator implements EntryAuthenticator {
  constructor(private readonly method: EntryMethod) {}

  supports(method: EntryMethod): boolean {
    return method === this.method;
  }

  async verify(token: string): Promise<boolean> {
    return token.length > 0;
  }
}

const authenticators: EntryAuthenticator[] = [
  new QrAuthenticator(),
  new FutureAuthenticator(EntryMethod.WIFI),
  new FutureAuthenticator(EntryMethod.GPS),
];

export async function verifyEntry(
  method: EntryMethod,
  token: string,
  context: EntryContext,
): Promise<boolean> {
  const authenticator = authenticators.find((x) => x.supports(method));
  if (!authenticator) return false;
  return authenticator.verify(token, context);
}
