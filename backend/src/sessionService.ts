import { EntryMethod, Gender, SeatState, SessionState } from '@prisma/client';
import { prisma } from './lib/prisma.js';
import { getSocket } from './socket.js';
import { config } from './config.js';
import { capacityRangeFor, seatCapacity, usageEndsAt } from './domain/sessionRules.js';
import { notifyUser } from './notifications.js';

const OPEN_STATES: SessionState[] = [SessionState.ACTIVE, SessionState.AWAY];

export class SessionConflictError extends Error {
  constructor(
    public readonly reason: 'seat_not_vacant' | 'already_using' | 'party_size',
    message: string,
  ) {
    super(message);
    this.name = 'SessionConflictError';
  }
}

export type StartSessionInput = {
  userId: string;
  storeId: string;
  /** QRを読み取った席（代表の席） */
  seatId: string;
  /** グループで一緒に確保するほかの席 */
  extraSeatIds?: string[];
  peopleCount: number;
  gender: Gender;
  entryMethod: EntryMethod;
};

/** 席の状態をまとめて通知する。 */
function emitSeats(seatIds: string[], state: SeatState) {
  for (const seatId of seatIds) getSocket().emit('seat:updated', { seatId, state });
}

/** セッションが確保している席のID（代表の席を含む。古いセッションは代表の席だけ）。 */
export async function heldSeatIds(session: { id: string; seatId: string }): Promise<string[]> {
  const held = await prisma.seat.findMany({ where: { heldById: session.id }, select: { id: true } });
  return [...new Set([session.seatId, ...held.map((s) => s.id)])];
}

/**
 * 席の確保とセッション作成を1つのトランザクションで行う。
 * グループは代表の席（QRを読み取った席）に加えてほかの空席も確保できる。席の定員の合計は
 * 人数以上かつ「人数以上の最初の偶数」までに限る（capacityRangeFor）。
 * 「空席なら利用中にする」を条件付き UPDATE で行うため、同じ席への同時リクエストが
 * あっても成功するのは1件だけになる（チェックと書き込みの間に隙間がない）。
 * 書き込みを先に行うことで、SQLite では書き込みロックを先に取得し、
 * 後続の「利用中セッションの有無」チェックも直列化される。
 */
export async function startSession(input: StartSessionInput) {
  const seatIds = [...new Set([input.seatId, ...(input.extraSeatIds ?? [])])];
  const seats = await prisma.seat.findMany({ where: { id: { in: seatIds }, storeId: input.storeId } });
  if (seats.length !== seatIds.length) {
    throw new SessionConflictError('seat_not_vacant', 'Seat not vacant');
  }
  const capacity = seats.reduce((sum, s) => sum + seatCapacity(s.type), 0);
  const range = capacityRangeFor(input.peopleCount);
  if (capacity < range.min || capacity > range.max) {
    throw new SessionConflictError('party_size', 'Seats do not fit the party size');
  }

  const session = await prisma.$transaction(async (tx) => {
    const claimed = await tx.seat.updateMany({
      where: { id: { in: seatIds }, storeId: input.storeId, state: SeatState.VACANT },
      data: { state: SeatState.IN_USE },
    });
    if (claimed.count !== seatIds.length) {
      // 1席でも埋まっていれば全体をロールバックする
      throw new SessionConflictError('seat_not_vacant', 'Seat not vacant');
    }

    const activeSession = await tx.session.findFirst({
      where: { userId: input.userId, state: { in: OPEN_STATES } },
    });
    if (activeSession) {
      // throw でトランザクションがロールバックされ、席は空席に戻る
      throw new SessionConflictError('already_using', 'Already using a seat');
    }

    const created = await tx.session.create({
      data: {
        userId: input.userId,
        seatId: input.seatId,
        storeId: input.storeId,
        peopleCount: input.peopleCount,
        gender: input.gender,
        entryMethod: input.entryMethod,
      },
    });
    await tx.seat.updateMany({ where: { id: { in: seatIds } }, data: { heldById: created.id } });
    return tx.session.findUniqueOrThrow({ where: { id: created.id }, include: { seat: true, heldSeats: true } });
  });

  emitSeats(seatIds, SeatState.IN_USE);
  getSocket().emit('session:started', { sessionId: session.id, seatId: session.seatId });
  return session;
}

export type FinishReason = 'user' | 'staff' | 'usage_limit' | 'away_limit';

/**
 * セッションを終了し席を解放する。付与したスタンプも返す。既に終了済みなら null。
 * 状態遷移は条件付き UPDATE で行うため、利用者の終了・店員の強制終了・
 * 自動解放が同時に走っても履歴やスタンプが二重に作られない。
 */
export async function finishSession(sessionId: string, reason: FinishReason, now: Date = new Date()) {
  const forced = reason !== 'user';
  const session = await prisma.session.findUnique({
    where: { id: sessionId },
    include: { seat: true, store: true, user: { select: { isGuest: true } } },
  });
  if (!session || !OPEN_STATES.includes(session.state)) return null;
  const seatIds = await heldSeatIds(session);

  // スタンプは利用者が自分で終了したとき・店員が解放したときに付与する。
  // 上限（利用2時間・離席30分）による自動解放、ゲストの利用では付与しない。
  const selected = stampEligible(reason) && !session.user.isGuest ? await drawStamp() : null;

  const ended = await prisma.$transaction(async (tx) => {
    const transitioned = await tx.session.updateMany({
      where: { id: session.id, state: { in: OPEN_STATES } },
      data: {
        state: forced ? SessionState.FORCE_ENDED : SessionState.ENDED,
        endedAt: now,
      },
    });
    if (transitioned.count !== 1) return null;

    await tx.seat.updateMany({ where: { id: { in: seatIds } }, data: { state: SeatState.VACANT, heldById: null } });
    const codes = (await tx.seat.findMany({ where: { id: { in: seatIds } }, orderBy: { code: 'asc' } })).map((s) => s.code);
    // 代表の席を先頭に、ほかの席を続ける（例: "T-01, T-02"）
    const seatCode = [session.seat.code, ...codes.filter((c) => c !== session.seat.code)].join(', ');
    await tx.usageHistory.create({
      data: {
        userId: session.userId,
        sessionId: session.id,
        seatCode,
        storeName: session.store.name,
        startedAt: session.startedAt,
        endedAt: now,
        forced,
      },
    });
    if (selected) {
      await tx.stampAcquisition.create({ data: { userId: session.userId, stampId: selected.id } });
    }
    return tx.session.findUniqueOrThrow({ where: { id: session.id } });
  });
  if (!ended) return null;


  emitSeats(seatIds, SeatState.VACANT);
  getSocket().emit(forced ? 'session:force-ended' : 'session:ended', { sessionId: session.id, reason });
  return { session: ended, stamp: selected ?? null };
}

/** 終了理由ごとのスタンプ付与可否。自動解放（usage_limit / away_limit）では付与しない。 */
export function stampEligible(reason: FinishReason): boolean {
  return reason === 'user' || reason === 'staff';
}

/** 重み付き抽選でスタンプを1つ選ぶ（有効なスタンプがなければ null）。 */
async function drawStamp() {
  const allStamps = await prisma.stampDesign.findMany({ where: { isActive: true } });
  const lottery = allStamps.flatMap((stamp) => Array.from({ length: stamp.weight }, () => stamp));
  return lottery[Math.floor(Math.random() * lottery.length)] ?? allStamps[0] ?? null;
}

/** 上限を超えたセッションの終了理由。超えていなければ null。 */
export function expiryReason(
  session: { state: SessionState; startedAt: Date; awayStartedAt: Date | null; extendedMinutes: number },
  now: Date,
): 'usage_limit' | 'away_limit' | null {
  if (!OPEN_STATES.includes(session.state)) return null;
  if (now.getTime() >= usageEndsAt(session).getTime()) {
    return 'usage_limit';
  }
  if (
    session.state === SessionState.AWAY &&
    session.awayStartedAt &&
    now.getTime() - session.awayStartedAt.getTime() >= config.awayLimitMinutes * 60_000
  ) {
    return 'away_limit';
  }
  return null;
}

const releaseMessages: Record<'usage_limit' | 'away_limit', string> = {
  usage_limit: '利用時間の上限に達したため、席を解放しました',
  away_limit: '離席時間の上限（30分）に達したため、席を解放しました',
};

/** 利用時間（2時間＋延長分）・離席30分の上限を超えたセッションを強制終了し、席を解放する。 */
export async function releaseExpiredSessions(now: Date = new Date()) {
  const sessions = await prisma.session.findMany({ where: { state: { in: OPEN_STATES } } });
  const released: { sessionId: string; reason: 'usage_limit' | 'away_limit' }[] = [];

  for (const session of sessions) {
    const reason = expiryReason(session, now);
    if (!reason) continue;
    const ended = await finishSession(session.id, reason, now);
    if (!ended) continue;
    await notifyUser(session.userId, `released_${reason}`, releaseMessages[reason]);
    released.push({ sessionId: session.id, reason });
  }
  return released;
}
