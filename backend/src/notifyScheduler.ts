import { SessionState } from '@prisma/client';
import { prisma } from './lib/prisma.js';
import { detectAwayNotice, detectUsageNotice } from './domain/sessionRules.js';
import { getSocket } from './socket.js';
import { notifyUser } from './notifications.js';
import { releaseExpiredSessions } from './sessionService.js';
import { config } from './config.js';

/** 延長できる人への案内（残り10分の通知に付ける。Wi-Fi接続の有無に関係なく送る） */
export const EXTEND_HINT = '延長する場合は、Wi-Fiに接続し、延長ボタンを押してください';

function usageMessage(kind: string, canExtend = false): string {
  if (kind === 'usage_10') return canExtend ? `利用終了まで10分です。${EXTEND_HINT}` : '利用終了まで10分です';
  if (kind === 'usage_5') return '利用終了まで5分です';
  if (kind === 'usage_end') return '利用時間が終了しました';
  return '利用時間を超過しています';
}

function awayMessage(kind: string): string {
  if (kind === 'away_10') return '離席終了まで10分です';
  if (kind === 'away_5') return '離席終了まで5分です';
  return '離席可能時間が終了しました';
}

/**
 * 1回分の定期処理: 期限通知を送り、その後で上限（利用2時間・離席30分）を超えた
 * セッションを強制終了して席を解放する。
 */
export async function runSchedulerTick(now: Date = new Date()): Promise<void> {
  const io = getSocket();
  const sessions = await prisma.session.findMany({
    where: { state: { in: [SessionState.ACTIVE, SessionState.AWAY] } },
    include: { seat: true },
  });

  for (const session of sessions) {
    const usageNotice = detectUsageNotice(session.startedAt, now, session.extendedMinutes);
    const awayNotice = session.awayStartedAt ? detectAwayNotice(session.awayStartedAt, now) : null;

    if (usageNotice === 'usage_10' && !session.notifiedUsage10) {
      await prisma.session.update({ where: { id: session.id }, data: { notifiedUsage10: true } });
      const canExtend = session.extensionCount < config.maxExtensions;
      await notifyUser(session.userId, usageNotice, usageMessage(usageNotice, canExtend));
    }
    if (usageNotice === 'usage_5' && !session.notifiedUsage5) {
      await prisma.session.update({ where: { id: session.id }, data: { notifiedUsage5: true } });
      await notifyUser(session.userId, usageNotice, usageMessage(usageNotice));
    }
    if (usageNotice === 'usage_end' && !session.notifiedUsageEnd) {
      await prisma.session.update({ where: { id: session.id }, data: { notifiedUsageEnd: true } });
      await notifyUser(session.userId, usageNotice, usageMessage(usageNotice));
    }
    if (usageNotice === 'overdue') {
      io.emit('staff:overdue', { sessionId: session.id, seatCode: session.seat.code });
    }

    if (awayNotice === 'away_10' && !session.notifiedAway10) {
      await prisma.session.update({ where: { id: session.id }, data: { notifiedAway10: true } });
      await notifyUser(session.userId, awayNotice, awayMessage(awayNotice));
    }
    if (awayNotice === 'away_5' && !session.notifiedAway5) {
      await prisma.session.update({ where: { id: session.id }, data: { notifiedAway5: true } });
      await notifyUser(session.userId, awayNotice, awayMessage(awayNotice));
    }
    if (awayNotice === 'away_end' && !session.notifiedAwayEnd) {
      await prisma.session.update({ where: { id: session.id }, data: { notifiedAwayEnd: true } });
      await notifyUser(session.userId, awayNotice, awayMessage(awayNotice));
    }
  }

  await releaseExpiredSessions(now);
}

export function startNotificationScheduler(): NodeJS.Timeout {
  return setInterval(() => {
    runSchedulerTick().catch((error) => {
      console.error('Scheduler tick failed', error);
    });
  }, 60_000);
}
