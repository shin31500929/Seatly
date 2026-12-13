import { PrismaClient } from '@prisma/client';

/**
 * SQLite はファイル単位でしか書き込みロックを持てないため、複数接続から
 * 同時にトランザクションを張るとロック待ちで固まり、タイムアウトしてしまう。
 * SQLite のときは接続を1本に絞り、トランザクションを Prisma 側で順番待ちさせる。
 * （PostgreSQL などに移行した場合は何もしない）
 */
export function resolveDatabaseUrl(url: string | undefined): string | undefined {
  if (!url?.startsWith('file:') || /[?&]connection_limit=/.test(url)) return url;
  return `${url}${url.includes('?') ? '&' : '?'}connection_limit=1`;
}

export const prisma = new PrismaClient({ datasourceUrl: resolveDatabaseUrl(process.env.DATABASE_URL) });
