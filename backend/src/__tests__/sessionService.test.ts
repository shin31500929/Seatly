import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Gender, EntryMethod, Rarity, SeatState, SessionState, SeatType } from '@prisma/client';

const emit = vi.fn();
const to = vi.fn(() => ({ emit }));
vi.mock('../socket.js', () => ({ getSocket: () => ({ emit, to }), userRoom: (id: string) => `user:${id}` }));

const { prisma } = await import('../lib/prisma.js');
const { startSession, finishSession, releaseExpiredSessions, SessionConflictError } = await import(
  '../sessionService.js'
);
const { runSchedulerTick } = await import('../notifyScheduler.js');

const MIN = 60_000;

async function resetDb() {
  await prisma.notification.deleteMany();
  await prisma.stampAcquisition.deleteMany();
  await prisma.usageHistory.deleteMany();
  await prisma.session.deleteMany();
  await prisma.seat.deleteMany();
  await prisma.store.deleteMany();
  await prisma.wifiNetwork.deleteMany();
  await prisma.user.deleteMany();
  await prisma.stampDesign.deleteMany();
}

async function fixture() {
  const store = await prisma.store.create({ data: { name: 'テスト店', layoutJson: '{}' } });
  const seat = await prisma.seat.create({ data: { storeId: store.id, code: 'A1', type: SeatType.COUNTER, x: 0, y: 0 } });
  const seat2 = await prisma.seat.create({ data: { storeId: store.id, code: 'A2', type: SeatType.COUNTER, x: 1, y: 0 } });
  const users = await Promise.all(
    ['u1', 'u2', 'u3', 'u4', 'u5'].map((n) =>
      prisma.user.create({ data: { email: `${n}@test.local`, passwordHash: 'x', name: n } }),
    ),
  );
  await prisma.stampDesign.create({ data: { title: 's', imageEmoji: '☕', rarity: Rarity.COMMON, weight: 1 } });
  return { store, seat, seat2, users };
}

function input(userId: string, storeId: string, seatId: string) {
  return { userId, storeId, seatId, peopleCount: 1, gender: Gender.NO_ANSWER, entryMethod: EntryMethod.QR };
}

/** セッションを作成し、開始時刻・離席開始時刻を過去にずらす */
async function seatedSession(
  userId: string,
  storeId: string,
  seatId: string,
  opts: { startedMinAgo: number; awayMinAgo?: number },
  now: Date,
) {
  const s = await startSession(input(userId, storeId, seatId));
  const away = opts.awayMinAgo !== undefined;
  await prisma.seat.update({ where: { id: seatId }, data: { state: away ? SeatState.AWAY : SeatState.IN_USE } });
  return prisma.session.update({
    where: { id: s.id },
    data: {
      startedAt: new Date(now.getTime() - opts.startedMinAgo * MIN),
      state: away ? SessionState.AWAY : SessionState.ACTIVE,
      awayStartedAt: away ? new Date(now.getTime() - opts.awayMinAgo! * MIN) : null,
    },
  });
}

beforeEach(async () => {
  emit.mockClear();
  await resetDb();
});

describe('startSession (double booking)', () => {
  it('lets only one of many concurrent requests take the same seat', async () => {
    const { store, seat, users } = await fixture();
    const results = await Promise.allSettled(users.map((u) => startSession(input(u.id, store.id, seat.id))));

    const ok = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === 'rejected');
    expect(ok).toHaveLength(1);
    expect(rejected).toHaveLength(users.length - 1);
    for (const r of rejected) expect(r.reason).toBeInstanceOf(SessionConflictError);
    expect(await prisma.session.count({ where: { seatId: seat.id } })).toBe(1);
    expect((await prisma.seat.findUniqueOrThrow({ where: { id: seat.id } })).state).toBe(SeatState.IN_USE);
  });

  it('rejects a seat that is not vacant', async () => {
    const { store, seat, users } = await fixture();
    await startSession(input(users[0].id, store.id, seat.id));
    await expect(startSession(input(users[1].id, store.id, seat.id))).rejects.toMatchObject({
      reason: 'seat_not_vacant',
    });
  });

  it('rejects a second seat for the same user and leaves that seat vacant', async () => {
    const { store, seat, seat2, users } = await fixture();
    await startSession(input(users[0].id, store.id, seat.id));
    await expect(startSession(input(users[0].id, store.id, seat2.id))).rejects.toMatchObject({
      reason: 'already_using',
    });
    expect((await prisma.seat.findUniqueOrThrow({ where: { id: seat2.id } })).state).toBe(SeatState.VACANT);
  });

  it('rejects a seat from a different store', async () => {
    const { seat, users } = await fixture();
    const other = await prisma.store.create({ data: { name: '別店', layoutJson: '{}' } });
    await expect(startSession(input(users[0].id, other.id, seat.id))).rejects.toBeInstanceOf(SessionConflictError);
  });
});

describe('finishSession', () => {
  it('ends a session only once under concurrent calls', async () => {
    const { store, seat, users } = await fixture();
    const s = await startSession(input(users[0].id, store.id, seat.id));
    const results = await Promise.all([finishSession(s.id, 'user'), finishSession(s.id, 'staff')]);

    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await prisma.usageHistory.count()).toBe(1);
    expect(await prisma.stampAcquisition.count()).toBe(1);
  });
});

describe('stamps', () => {
  it.each([
    ['user', 1],
    ['staff', 1],
    ['usage_limit', 0],
    ['away_limit', 0],
  ] as const)('awards %s endings %i stamp(s)', async (reason, count) => {
    const { store, seat, users } = await fixture();
    const s = await startSession(input(users[0].id, store.id, seat.id));
    const result = await finishSession(s.id, reason);
    expect(await prisma.stampAcquisition.count()).toBe(count);
    expect(result?.stamp ? 1 : 0).toBe(count);
  });
});

describe('releaseExpiredSessions', () => {
  const now = new Date('2026-01-01T12:00:00Z');

  it('frees a seat after 30 minutes away', async () => {
    const { store, seat, users } = await fixture();
    const s = await seatedSession(users[0].id, store.id, seat.id, { startedMinAgo: 60, awayMinAgo: 30 }, now);

    expect(await releaseExpiredSessions(now)).toEqual([{ sessionId: s.id, reason: 'away_limit' }]);
    expect((await prisma.session.findUniqueOrThrow({ where: { id: s.id } })).state).toBe(SessionState.FORCE_ENDED);
    expect((await prisma.seat.findUniqueOrThrow({ where: { id: seat.id } })).state).toBe(SeatState.VACANT);
    const history = await prisma.usageHistory.findUniqueOrThrow({ where: { sessionId: s.id } });
    expect(history.forced).toBe(true);
    expect(await prisma.notification.count({ where: { userId: users[0].id, kind: 'released_away_limit' } })).toBe(1);
    // 自動解放ではスタンプを付与しない
    expect(await prisma.stampAcquisition.count()).toBe(0);
    expect(emit).toHaveBeenCalledWith('seat:updated', { seatId: seat.id, state: SeatState.VACANT });
  });

  it('frees a seat after 2 hours of use', async () => {
    const { store, seat, users } = await fixture();
    const s = await seatedSession(users[0].id, store.id, seat.id, { startedMinAgo: 120 }, now);

    expect(await releaseExpiredSessions(now)).toEqual([{ sessionId: s.id, reason: 'usage_limit' }]);
    expect((await prisma.seat.findUniqueOrThrow({ where: { id: seat.id } })).state).toBe(SeatState.VACANT);
    expect(await prisma.stampAcquisition.count()).toBe(0);
  });

  it('applies the 2 hour limit even while away', async () => {
    const { store, seat, users } = await fixture();
    const s = await seatedSession(users[0].id, store.id, seat.id, { startedMinAgo: 125, awayMinAgo: 5 }, now);
    expect(await releaseExpiredSessions(now)).toEqual([{ sessionId: s.id, reason: 'usage_limit' }]);
  });

  it('keeps sessions that are within both limits', async () => {
    const { store, seat, seat2, users } = await fixture();
    await seatedSession(users[0].id, store.id, seat.id, { startedMinAgo: 119 }, now);
    await seatedSession(users[1].id, store.id, seat2.id, { startedMinAgo: 60, awayMinAgo: 29 }, now);

    expect(await releaseExpiredSessions(now)).toEqual([]);
    expect(await prisma.session.count({ where: { state: { in: [SessionState.ACTIVE, SessionState.AWAY] } } })).toBe(2);
  });

  it('lets a new user take the freed seat', async () => {
    const { store, seat, users } = await fixture();
    await seatedSession(users[0].id, store.id, seat.id, { startedMinAgo: 60, awayMinAgo: 31 }, now);
    await releaseExpiredSessions(now);
    await expect(startSession(input(users[1].id, store.id, seat.id))).resolves.toBeTruthy();
  });
});

describe('runSchedulerTick', () => {
  it('tells the customer how to extend 10 minutes before the end, Wi-Fi or not', async () => {
    const now = new Date('2026-01-01T12:00:00Z');
    const { store, seat, users } = await fixture();
    const s = await seatedSession(users[0].id, store.id, seat.id, { startedMinAgo: 112 }, now);

    await runSchedulerTick(now);
    const notice = await prisma.notification.findFirstOrThrow({ where: { userId: users[0].id, kind: 'usage_10' } });
    expect(notice.message).toBe('利用終了まで10分です。延長する場合は、Wi-Fiに接続し、延長ボタンを押してください');

    // 延長済みなら、延長後の10分前には延長の案内を付けない
    await prisma.notification.deleteMany();
    await prisma.session.update({ where: { id: s.id }, data: { extensionCount: 1, extendedMinutes: 60, notifiedUsage10: false } });
    await runSchedulerTick(new Date(now.getTime() + 60 * MIN));
    const later = await prisma.notification.findFirstOrThrow({ where: { userId: users[0].id, kind: 'usage_10' } });
    expect(later.message).toBe('利用終了まで10分です');
  });

  it('sends the end notice and then frees the seat in the same tick', async () => {
    const now = new Date('2026-01-01T12:00:00Z');
    const { store, seat, users } = await fixture();
    const s = await seatedSession(users[0].id, store.id, seat.id, { startedMinAgo: 40, awayMinAgo: 30 }, now);

    await runSchedulerTick(now);

    const kinds = (await prisma.notification.findMany({ where: { userId: users[0].id } })).map((n) => n.kind);
    expect(kinds).toEqual(expect.arrayContaining(['away_end', 'released_away_limit']));
    // 通知は本人のルームへすぐ送られる
    expect(to).toHaveBeenCalledWith(`user:${users[0].id}`);
    expect(emit).toHaveBeenCalledWith('notification', expect.objectContaining({ kind: 'away_end', userId: users[0].id }));
    expect((await prisma.session.findUniqueOrThrow({ where: { id: s.id } })).state).toBe(SessionState.FORCE_ENDED);
    expect((await prisma.seat.findUniqueOrThrow({ where: { id: seat.id } })).state).toBe(SeatState.VACANT);
  });
});
