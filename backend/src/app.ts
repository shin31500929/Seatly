import express, { type Request, type Response } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import { EntryMethod, Gender, Prisma, Role, SeatState, SessionState } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from './lib/prisma.js';
import { requireAuth, requireStore, signJwt } from './auth.js';
import { customerCredentialsSchema, displayName, nameKey } from './customerAuth.js';
import {
  checkEntry,
  checkStoreWifi,
  storeEntrySettings,
  seatIdFromQrToken,
  isOnStoreNetwork,
  isValidTime,
  normalizeIp,
  splitNetworks,
} from './entryAuth.js';
import { getSocket } from './socket.js';
import { config } from './config.js';
import { seatColor, usageEndsAt } from './domain/sessionRules.js';
import { adminRouter } from './adminRoutes.js';
import { expiryReason, finishSession, heldSeatIds, SessionConflictError, startSession } from './sessionService.js';
import { pushSubscriptionSchema, removeSubscription, saveSubscription, vapidKeys } from './push.js';

const startSchema = z.object({
  storeId: z.string(),
  seatId: z.string(),
  /** グループで一緒に確保するほかの席（QRを読み取った席以外） */
  extraSeatIds: z.array(z.string()).max(8).default([]),
  peopleCount: z.number().int().min(1).max(8),
  gender: z.nativeEnum(Gender),
  entryMethod: z.nativeEnum(EntryMethod),
  entryToken: z.string().min(1),
});

export const app = express();

/** 画面に渡す利用時間のルール（延長分はセッションごとの extendedMinutes で足す） */
const sessionLimits = {
  usageMinutes: config.usageLimitMinutes,
  awayMinutes: config.awayLimitMinutes,
  extensionMinutes: config.extensionMinutes,
  maxExtensions: config.maxExtensions,
  extendWindowMinutes: config.extendWindowMinutes,
};

// 店舗Wi-Fiの判定は接続元IPで行う。プロキシ/ロードバランサの背後では TRUST_PROXY を設定して
// X-Forwarded-For から実際の接続元を取る（未設定のまま背後に置くと全員がプロキシのIPに見える）。
const trustProxy = process.env.TRUST_PROXY;
if (trustProxy) {
  app.set('trust proxy', /^\d+$/.test(trustProxy) ? Number(trustProxy) : trustProxy === 'true' ? true : trustProxy);
}

app.use(helmet());
app.use(
  cors({
    origin: process.env.CORS_ORIGIN?.split(',') ?? ['http://localhost:5173'],
    credentials: true,
  }),
);
app.use(express.json({ limit: '200kb' }));
// テスト実行中はリクエストログを出さない（意図的な 409 などがエラーに見えるため）
if (process.env.NODE_ENV !== 'test') app.use(morgan('dev'));
app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
  }),
);

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

// ログイン・新規登録はパスワード総当たりや大量登録を防ぐため、全体より厳しく制限する
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => process.env.NODE_ENV === 'test',
});

/**
 * お客さまの新規登録（フルネーム＋生年月日）。作成されるのは常に一般利用者。
 * 同じ名前・生年月日の組み合わせは1人だけ登録できる。
 */
app.post('/api/auth/register', authLimiter, async (req, res) => {
  const parsed = customerCredentialsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: 'Invalid registration', issues: parsed.error.issues.map((i) => i.path.join('.')) });
    return;
  }
  const key = nameKey(parsed.data.name);
  const exists = await prisma.user.findUnique({ where: { nameKey_birthDate: { nameKey: key, birthDate: parsed.data.birthDate } } });
  if (exists) {
    res.status(409).json({ message: 'Already registered' });
    return;
  }
  const user = await prisma.user.create({
    data: { name: displayName(parsed.data.name), nameKey: key, birthDate: parsed.data.birthDate, role: Role.USER },
  });
  const token = signJwt({ id: user.id, role: user.role, name: user.name, portal: 'user' });
  res.status(201).json({ token, role: user.role, name: user.name });
});

/** お客さまのログイン（フルネーム＋生年月日）。 */
app.post('/api/auth/customer-login', authLimiter, async (req, res) => {
  const parsed = customerCredentialsSchema.safeParse(req.body);
  const user = parsed.success
    ? await prisma.user.findUnique({
        where: { nameKey_birthDate: { nameKey: nameKey(parsed.data.name), birthDate: parsed.data.birthDate } },
      })
    : null;
  if (!user || user.role !== Role.USER) {
    res.status(401).json({ message: 'Invalid customer credentials' });
    return;
  }
  const token = signJwt({ id: user.id, role: user.role, name: user.name, portal: 'user' });
  res.json({ token, role: user.role, name: user.name });
});

/**
 * ゲストとして利用（登録なし）。名前・生年月日を持たない一時的な利用者を作る。
 * 席の利用はできるが、スタンプは付かない。ログアウトすると同じゲストには戻れない。
 */
app.post('/api/auth/guest', authLimiter, async (_req, res) => {
  const user = await prisma.user.create({ data: { name: 'ゲスト', role: Role.USER, isGuest: true } });
  const token = signJwt({ id: user.id, role: user.role, name: user.name, portal: 'user' });
  res.status(201).json({ token, role: user.role, name: user.name, guest: true });
});

const loginIdSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,32}$/, '半角英数字と . _ - で3〜32文字');
const storePasswordSchema = z.string().min(8).max(72);

/**
 * 店舗アカウントのログイン（ID＋パスワード）。店員画面・管理画面のどちらからでも同じアカウントで入れる。
 * トークンにはどちらの画面から入ったかを入れ、店員画面のトークンでは管理画面のAPIを使えないようにする。
 */
app.post('/api/auth/login', authLimiter, async (req, res) => {
  const schema = z.object({
    loginId: z.string().trim().toLowerCase().min(1).max(32),
    password: z.string().min(1).max(72),
    portal: z.enum(['staff', 'admin']),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: parsed.error.flatten() });
    return;
  }

  const user = await prisma.user.findUnique({ where: { loginId: parsed.data.loginId } });
  const ok = user?.passwordHash != null && (await bcrypt.compare(parsed.data.password, user.passwordHash));
  if (!user || !ok || user.role !== Role.STORE || !user.storeId) {
    res.status(401).json({ message: 'Invalid credentials' });
    return;
  }

  const token = signJwt({ id: user.id, role: user.role, name: user.name, portal: parsed.data.portal });
  res.json({ token, role: user.role, name: user.name, portal: parsed.data.portal });
});

/** 店舗アカウントの新規作成。店舗（名前）とその店舗のアカウント（ID＋パスワード）を同時に作り、管理画面にログインした状態で返す。 */
app.post('/api/auth/store-signup', authLimiter, async (req, res) => {
  const schema = z.object({
    storeName: z.string().trim().min(1).max(40),
    loginId: loginIdSchema,
    password: storePasswordSchema,
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: 'Invalid input', issues: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
    return;
  }
  const { storeName, loginId, password } = parsed.data;
  if (await prisma.user.findUnique({ where: { loginId } })) {
    res.status(409).json({ message: 'ID already used' });
    return;
  }
  const passwordHash = await bcrypt.hash(password, 10);
  try {
    const store = await prisma.store.create({
      data: {
        name: storeName,
        layoutJson: JSON.stringify({ width: 360, height: 400 }),
        account: { create: { loginId, passwordHash, name: storeName, role: Role.STORE } },
      },
      include: { account: true },
    });
    const user = store.account!;
    const token = signJwt({ id: user.id, role: user.role, name: user.name, portal: 'admin' });
    res.status(201).json({ token, role: user.role, name: user.name, portal: 'admin' });
  } catch (error) {
    // 同時に同じIDで作られた場合
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      res.status(409).json({ message: 'ID already used' });
      return;
    }
    throw error;
  }
});

app.get('/api/stores', requireAuth, async (_req, res) => {
  const stores = await prisma.store.findMany({ include: { seats: true } });
  const payload = stores.map((store) => {
    const total = store.seats.length;
    const using = store.seats.filter((x) => x.state !== SeatState.VACANT).length;
    return {
      id: store.id,
      name: store.name,
      layoutJson: JSON.parse(store.layoutJson),
      congestionRate: total === 0 ? 0 : Math.round((using / total) * 100),
      totalSeats: total,
    };
  });
  res.json(payload);
});

app.get('/api/stores/:storeId/seats', requireAuth, async (req, res) => {
  const storeId = String(req.params.storeId);
  const seats = await prisma.seat.findMany({ where: { storeId } });
  res.json(
    seats.map((seat) => ({
      ...seat,
      color: seatColor(seat.state),
    })),
  );
});

app.get('/api/sessions/current', requireAuth, async (req, res) => {
  const session = await prisma.session.findFirst({
    where: {
      userId: req.authUser!.id,
      state: { in: [SessionState.ACTIVE, SessionState.AWAY] },
    },
    include: { seat: true, heldSeats: true, store: { select: { id: true, name: true } } },
    orderBy: { startedAt: 'desc' },
  });
  res.json({
    session,
    limits: sessionLimits,
  });
});

/**
 * 席のQRコードを読み取ったあと、どの店舗のどの席かを返す（画面でその席の利用開始シートを開く）。
 * 署名だけを確かめる。店舗Wi-Fi・受付時間は利用開始のときにサーバーで確認する。
 */
app.post('/api/entry/seat', requireAuth, async (req, res) => {
  const parsed = z.object({ entryToken: z.string().min(1).max(200) }).safeParse(req.body);
  const seatId = parsed.success ? seatIdFromQrToken(parsed.data.entryToken) : null;
  const seat = seatId ? await prisma.seat.findUnique({ where: { id: seatId }, include: { store: { select: { id: true, name: true } } } }) : null;
  if (!seat) {
    res.status(404).json({ message: 'Unknown seat QR code' });
    return;
  }
  const { store, ...rest } = seat;
  res.json({ storeId: store.id, storeName: store.name, seat: { ...rest, color: seatColor(seat.state) } });
});

app.post('/api/sessions/start', requireAuth, async (req, res) => {
  const parsed = startSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: parsed.error.flatten() });
    return;
  }

  const seat = await prisma.seat.findUnique({ where: { id: parsed.data.seatId } });
  if (!seat || seat.storeId !== parsed.data.storeId) {
    res.status(404).json({ message: 'Seat not found' });
    return;
  }

  const store = await prisma.store.findUniqueOrThrow({ where: { id: seat.storeId }, include: { wifiNetworks: true } });
  const entry = await checkEntry({
    method: parsed.data.entryMethod,
    token: parsed.data.entryToken,
    seatId: seat.id,
    store: storeEntrySettings(store),
    clientIp: req.ip,
  });
  if (entry !== 'ok') {
    const messages = {
      invalid: 'Entry authentication failed',
      outside_hours: 'Outside entry hours',
      wifi_not_configured: 'Store Wi-Fi not configured',
      not_on_store_wifi: 'Not on store Wi-Fi',
    } as const;
    res.status(403).json({
      message: messages[entry],
      ...(entry === 'outside_hours' ? { openTime: store.entryOpenTime, closeTime: store.entryCloseTime } : {}),
    });
    return;
  }

  // 空席チェックと席の確保はトランザクション内で原子的に行う（二重利用防止）
  try {
    const session = await startSession({
      userId: req.authUser!.id,
      storeId: parsed.data.storeId,
      seatId: seat.id,
      extraSeatIds: parsed.data.extraSeatIds,
      peopleCount: parsed.data.peopleCount,
      gender: parsed.data.gender,
      entryMethod: parsed.data.entryMethod,
    });
    res.status(201).json(session);
  } catch (error) {
    if (error instanceof SessionConflictError) {
      res.status(error.reason === 'party_size' ? 400 : 409).json({ message: error.message });
      return;
    }
    throw error;
  }
});

app.post('/api/sessions/:sessionId/leave', requireAuth, async (req, res) => {
  const sessionId = String(req.params.sessionId);
  const session = await prisma.session.findUnique({ where: { id: sessionId } });
  if (!session || session.userId !== req.authUser!.id || session.state !== SessionState.ACTIVE) {
    res.status(404).json({ message: 'Session not found' });
    return;
  }
  const seatIds = await heldSeatIds(session);

  const updated = await prisma.$transaction(async (tx) => {
    const changed = await tx.session.updateMany({
      where: { id: session.id, state: SessionState.ACTIVE },
      data: { state: SessionState.AWAY, awayStartedAt: new Date() },
    });
    if (changed.count !== 1) return null;
    await tx.seat.updateMany({ where: { id: { in: seatIds } }, data: { state: SeatState.AWAY } });
    return tx.session.findUniqueOrThrow({ where: { id: session.id } });
  });
  if (!updated) {
    res.status(409).json({ message: 'Session is no longer active' });
    return;
  }

  for (const seatId of seatIds) getSocket().emit('seat:updated', { seatId, state: SeatState.AWAY });
  getSocket().emit('session:away-started', { sessionId: session.id });
  res.json(updated);
});

app.post('/api/sessions/:sessionId/return', requireAuth, async (req, res) => {
  const sessionId = String(req.params.sessionId);
  const session = await prisma.session.findUnique({ where: { id: sessionId } });
  if (!session || session.userId !== req.authUser!.id || session.state !== SessionState.AWAY) {
    res.status(404).json({ message: 'Session not found' });
    return;
  }

  // 定期処理より先に復帰操作が届いても、上限を過ぎていれば復帰させず席を解放する
  const expired = expiryReason(session, new Date());
  if (expired) {
    await finishSession(session.id, expired);
    res.status(409).json({ message: 'Time limit exceeded; seat was released', reason: expired });
    return;
  }
  const seatIds = await heldSeatIds(session);

  const updated = await prisma.$transaction(async (tx) => {
    const changed = await tx.session.updateMany({
      where: { id: session.id, state: SessionState.AWAY },
      data: { state: SessionState.ACTIVE, awayStartedAt: null },
    });
    if (changed.count !== 1) return null;
    await tx.seat.updateMany({ where: { id: { in: seatIds } }, data: { state: SeatState.IN_USE } });
    return tx.session.findUniqueOrThrow({ where: { id: session.id } });
  });
  if (!updated) {
    res.status(409).json({ message: 'Session is no longer away' });
    return;
  }

  for (const seatId of seatIds) getSocket().emit('seat:updated', { seatId, state: SeatState.IN_USE });
  getSocket().emit('session:away-ended', { sessionId: session.id });
  res.json(updated);
});

/**
 * 利用時間の延長。残り extendWindowMinutes 分以下になったら、着席中（離席中は不可）に
 * 店舗Wi-Fiから接続していれば extensionMinutes 分延長できる（maxExtensions 回まで）。
 */
app.post('/api/sessions/:sessionId/extend', requireAuth, async (req, res) => {
  const sessionId = String(req.params.sessionId);
  const session = await prisma.session.findUnique({
    where: { id: sessionId },
    include: { store: { include: { wifiNetworks: true } } },
  });
  if (!session || session.userId !== req.authUser!.id) {
    res.status(404).json({ message: 'Session not found' });
    return;
  }
  const now = new Date();
  const expired = expiryReason(session, now);
  if (expired) {
    await finishSession(session.id, expired);
    res.status(409).json({ message: 'Time limit exceeded; seat was released', reason: expired });
    return;
  }
  if (session.state !== SessionState.ACTIVE) {
    res.status(409).json({ message: session.state === SessionState.AWAY ? 'Return to your seat to extend' : 'Session is no longer active' });
    return;
  }
  if (session.extensionCount >= config.maxExtensions) {
    res.status(409).json({ message: 'No more extensions' });
    return;
  }
  if (usageEndsAt(session).getTime() - now.getTime() > config.extendWindowMinutes * 60_000) {
    res.status(409).json({ message: 'Too early to extend' });
    return;
  }
  const wifi = checkStoreWifi(storeEntrySettings(session.store), req.ip);
  if (wifi !== 'ok') {
    res.status(403).json({ message: wifi === 'wifi_not_configured' ? 'Store Wi-Fi not configured' : 'Not on store Wi-Fi' });
    return;
  }

  // 同時に2回押されても1回分だけ延長する
  const changed = await prisma.session.updateMany({
    where: { id: session.id, state: SessionState.ACTIVE, extensionCount: session.extensionCount },
    data: {
      extensionCount: { increment: 1 },
      extendedMinutes: { increment: config.extensionMinutes },
      // 延長後の終了時刻に向けて、残り10分・5分・終了の通知をもう一度送る
      notifiedUsage10: false,
      notifiedUsage5: false,
      notifiedUsageEnd: false,
    },
  });
  if (changed.count !== 1) {
    res.status(409).json({ message: 'Session is no longer active' });
    return;
  }
  const updated = await prisma.session.findUniqueOrThrow({ where: { id: session.id } });
  getSocket().emit('session:extended', { sessionId: session.id });
  res.json(updated);
});

app.post('/api/sessions/:sessionId/end', requireAuth, async (req, res) => {
  const sessionId = String(req.params.sessionId);
  const session = await prisma.session.findUnique({ where: { id: sessionId } });
  if (!session || session.userId !== req.authUser!.id) {
    res.status(404).json({ message: 'Session not found' });
    return;
  }
  const result = await finishSession(session.id, 'user');
  if (!result) {
    res.status(409).json({ message: 'Session already ended' });
    return;
  }
  res.json({ ...result.session, stamp: result.stamp });
});

/** 座席モニター（強制解放を含む）は店員画面と管理画面の両方で使う。 */
const seatMonitorAccess = [requireAuth, requireStore('staff', 'admin')];

async function myStore(req: Request) {
  return prisma.store.findUniqueOrThrow({ where: { id: req.storeId! } });
}

app.post('/api/staff/sessions/:sessionId/force-end', ...seatMonitorAccess, async (req, res) => {
  const sessionId = String(req.params.sessionId);
  // ほかの店舗のセッションは存在しないものとして扱う
  const target = await prisma.session.findFirst({ where: { id: sessionId, storeId: req.storeId }, select: { id: true } });
  const result = target ? await finishSession(sessionId, 'staff') : null;
  if (!result) {
    res.status(404).json({ message: 'Session not found' });
    return;
  }
  res.json(result.session);
});

// 座席モニター（ログイン中の店舗のみ）：各席の利用中セッション（強制解放に必要なID・経過時間・人数）を含める。利用者名は出さない
app.get('/api/staff/seats', ...seatMonitorAccess, async (req, res) => {
  const store = await myStore(req);
  const storeId = store.id;
  const seats = await prisma.seat.findMany({
    where: { storeId },
    orderBy: { code: 'asc' },
    include: {
      sessions: {
        where: { state: { in: [SessionState.ACTIVE, SessionState.AWAY] } },
        orderBy: { startedAt: 'desc' },
        take: 1,
        include: { heldSeats: { select: { code: true } } },
      },
      // グループで一緒に確保された席（代表の席ではない席）にも同じセッションを出す
      heldBy: { include: { heldSeats: { select: { code: true } } } },
    },
  });
  res.json({
    store: { id: store.id, name: store.name, layoutJson: JSON.parse(store.layoutJson) },
    seats: seats.map(({ sessions, heldBy, ...seat }) => {
      const open = sessions[0] ?? (heldBy && (heldBy.state === SessionState.ACTIVE || heldBy.state === SessionState.AWAY) ? heldBy : undefined);
      const session = open
        ? {
            id: open.id,
            state: open.state,
            peopleCount: open.peopleCount,
            startedAt: open.startedAt,
            awayStartedAt: open.awayStartedAt,
            extendedMinutes: open.extendedMinutes,
            seatCodes: open.heldSeats.map((s) => s.code).sort(),
          }
        : null;
      return { ...seat, color: seatColor(seat.state), session };
    }),
    limits: sessionLimits,
  });
});

app.get('/api/staff/dashboard', ...seatMonitorAccess, async (req, res) => {
  const store = await myStore(req);
  const sessions = await prisma.session.findMany({
    where: { storeId: store.id, state: { in: [SessionState.ACTIVE, SessionState.AWAY] } },
    include: { seat: true },
  });

  const now = Date.now();
  const overdue = sessions.filter((s) => now > usageEndsAt(s).getTime()).length;
  const awayCount = sessions.filter((s) => s.state === SessionState.AWAY).length;
  const active = sessions.filter((s) => s.state === SessionState.ACTIVE).length;

  const seats = await prisma.seat.findMany({ where: { storeId: store.id } });
  const vacant = seats.filter((s) => s.state === SeatState.VACANT).length;
  const congestionRate = seats.length === 0 ? 0 : Math.round(((seats.length - vacant) / seats.length) * 100);

  res.json({
    congestionRate,
    activeUsers: active,
    awayUsers: awayCount,
    vacantSeats: vacant,
    overtimeUsers: overdue,
  });
});

app.use('/api/admin', requireAuth, requireStore('admin'), adminRouter);

app.get('/api/stamps/me', requireAuth, async (req, res) => {
  const stamps = await prisma.stampAcquisition.findMany({
    where: { userId: req.authUser!.id },
    include: { stamp: true },
    orderBy: { acquiredAt: 'desc' },
  });
  res.json(stamps);
});

app.get('/api/history/me', requireAuth, async (req, res) => {
  const history = await prisma.usageHistory.findMany({
    where: { userId: req.authUser!.id },
    orderBy: { endedAt: 'desc' },
  });
  res.json(history);
});

// スマホ・PCへのプッシュ通知（Web Push）。ブラウザはこの公開鍵で宛先を作り、宛先をサーバーに登録する
app.get('/api/push/public-key', (_req, res) => {
  res.json({ publicKey: vapidKeys()?.publicKey ?? null });
});

app.post('/api/push/subscriptions', requireAuth, async (req, res) => {
  const parsed = pushSubscriptionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid push subscription' });
  if (!vapidKeys()) return res.status(503).json({ message: 'Push not configured' });
  await saveSubscription(req.authUser!.id, parsed.data);
  res.status(201).json({ ok: true });
});

// この端末の通知が、ログイン中の人の宛先としてオンになっているか（画面の表示用）
app.post('/api/push/subscriptions/status', requireAuth, async (req, res) => {
  const parsed = z.object({ endpoint: z.string().max(2000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid push subscription' });
  const found = await prisma.pushSubscription.findUnique({ where: { endpoint: parsed.data.endpoint } });
  res.json({ active: found?.userId === req.authUser!.id });
});

app.delete('/api/push/subscriptions', requireAuth, async (req, res) => {
  const parsed = z.object({ endpoint: z.string().max(2000) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ message: 'Invalid push subscription' });
  await removeSubscription(req.authUser!.id, parsed.data.endpoint);
  res.json({ ok: true });
});

app.get('/api/notifications/me', requireAuth, async (req, res) => {
  const items = await prisma.notification.findMany({
    where: { userId: req.authUser!.id },
    orderBy: { createdAt: 'desc' },
    take: 50,
  });
  res.json(items);
});
