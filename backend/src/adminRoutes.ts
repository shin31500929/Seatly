import { Router, type Request, type Response } from 'express';
import { Prisma, SeatState, SeatType, SessionState } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from './lib/prisma.js';
import { getSocket } from './socket.js';
import { MAX_TERRACE_CAPACITY } from './domain/sessionRules.js';
import { createSeatQrToken, isOnStoreNetwork, isValidNetwork, isValidTime, normalizeIp, splitNetworks } from './entryAuth.js';

/**
 * 管理画面用 API（/api/admin 配下）。店舗アカウントが管理画面からログインしたときだけ使え、
 * 扱えるのはそのアカウントの店舗だけ（認証・店舗の特定は app.ts の requireStore('admin')）。
 * - 店舗: 名前の変更、パスワードの変更、店舗の削除（店舗アカウントも一緒に消える）
 * - 座席: 追加・編集・削除（利用中/離席中の席は削除不可）、配置図、席QR
 * - 入店設定: QRの受付時間
 * - 店舗Wi-Fi: 登録・編集・削除（登録したものすべてをこの店舗で使う）
 */
export const adminRouter = Router();

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

function invalid(res: Response, error: z.ZodError) {
  res.status(400).json({ message: 'Invalid input', issues: error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
}

/** 座席の配置が変わったことを各画面に知らせる（座席マップを読み直してもらう）。 */
function emitLayoutChanged(storeId: string) {
  getSocket().emit('store:layout-changed', { storeId });
}

const storeId = (req: Request) => req.storeId!;

/** この店舗の席。ほかの店舗の席は存在しないものとして扱う。 */
async function ownSeat(req: Request, res: Response) {
  const seat = await prisma.seat.findFirst({ where: { id: String(req.params.seatId), storeId: storeId(req) } });
  if (!seat) res.status(404).json({ message: 'Seat not found' });
  return seat;
}

// ---- 店舗・アカウント ----

adminRouter.get('/store', async (req, res) => {
  const store = await prisma.store.findUniqueOrThrow({
    where: { id: storeId(req) },
    include: { account: { select: { loginId: true } } },
  });
  res.json({ id: store.id, name: store.name, layoutJson: JSON.parse(store.layoutJson), loginId: store.account?.loginId ?? null });
});

const storeSchema = z.object({ name: z.string().trim().min(1).max(40) });

adminRouter.patch('/store', async (req, res) => {
  const parsed = storeSchema.safeParse(req.body);
  if (!parsed.success) return invalid(res, parsed.error);
  const id = storeId(req);
  await prisma.$transaction([
    prisma.store.update({ where: { id }, data: { name: parsed.data.name } }),
    // アカウントの表示名は店舗名と同じ
    prisma.user.updateMany({ where: { storeId: id }, data: { name: parsed.data.name } }),
  ]);
  emitLayoutChanged(id);
  res.json({ id, name: parsed.data.name });
});

/**
 * 自分の店舗を削除する。席・セッション・店舗Wi-Fi・店舗アカウントも一緒に消える（元に戻せない）。
 * 利用中・離席中のお客さまがいるあいだは削除しない。条件付き DELETE なので、同時に利用開始されても消えない。
 * 利用履歴は席番号・店舗名をコピーして持つので残り、スタンプも残る。
 */
adminRouter.delete('/store', async (req, res) => {
  const id = storeId(req);
  const deleted = await prisma.store.deleteMany({
    where: {
      id,
      seats: { none: { state: { not: SeatState.VACANT } } },
      sessions: { none: { state: { in: [SessionState.ACTIVE, SessionState.AWAY] } } },
    },
  });
  if (deleted.count !== 1) {
    res.status(409).json({ message: 'Store has seats in use' });
    return;
  }
  emitLayoutChanged(id);
  res.status(204).end();
});

const passwordSchema = z.object({ currentPassword: z.string().min(1).max(72), newPassword: z.string().min(8).max(72) });

adminRouter.put('/account/password', async (req, res) => {
  const parsed = passwordSchema.safeParse(req.body);
  if (!parsed.success) return invalid(res, parsed.error);
  const user = await prisma.user.findUniqueOrThrow({ where: { id: req.authUser!.id } });
  if (!user.passwordHash || !(await bcrypt.compare(parsed.data.currentPassword, user.passwordHash))) {
    res.status(400).json({ message: 'Wrong current password' });
    return;
  }
  await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(parsed.data.newPassword, 10) } });
  res.status(204).end();
});

// ---- 座席 ----

const seatSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{1,10}$/, '英数字とハイフン10文字まで'),
  type: z.nativeEnum(SeatType),
  /** テラス席の人数。ほかの種類では無視する */
  capacity: z.number().int().min(1).max(MAX_TERRACE_CAPACITY).nullable().optional(),
  x: z.number().int().min(0).max(2000),
  y: z.number().int().min(0).max(2000),
});

/** 人数を持てるのはテラス席だけ。テラス以外にしたら人数を消し、テラスで未指定なら今の値（なければ2名）にする。 */
function seatCapacityFor(type: SeatType, requested: number | null | undefined, current: number | null): number | null {
  if (type !== SeatType.TERRACE) return null;
  return requested ?? current ?? 2;
}

adminRouter.get('/seats', async (req, res) => {
  const seats = await prisma.seat.findMany({ where: { storeId: storeId(req) }, orderBy: { code: 'asc' } });
  res.json(seats);
});

adminRouter.post('/seats', async (req, res) => {
  const parsed = seatSchema.safeParse(req.body);
  if (!parsed.success) return invalid(res, parsed.error);
  try {
    const capacity = seatCapacityFor(parsed.data.type, parsed.data.capacity, null);
    const seat = await prisma.seat.create({ data: { storeId: storeId(req), ...parsed.data, capacity } });
    emitLayoutChanged(storeId(req));
    res.status(201).json(seat);
  } catch (error) {
    if (isUniqueViolation(error)) {
      res.status(409).json({ message: 'Seat code already exists' });
      return;
    }
    throw error;
  }
});

adminRouter.patch('/seats/:seatId', async (req, res) => {
  const parsed = seatSchema.partial().safeParse(req.body);
  if (!parsed.success) return invalid(res, parsed.error);
  const seat = await ownSeat(req, res);
  if (!seat) return;
  try {
    // 利用中の席でも席番号・種類・位置は変えられる（利用状態には触れない）
    // 人数の変更は次に始まる利用から（利用中のグループの確保席はそのまま）
    const capacity = seatCapacityFor(parsed.data.type ?? seat.type, parsed.data.capacity, seat.capacity);
    const updated = await prisma.seat.update({ where: { id: seat.id }, data: { ...parsed.data, capacity } });
    emitLayoutChanged(seat.storeId);
    res.json(updated);
  } catch (error) {
    if (isUniqueViolation(error)) {
      res.status(409).json({ message: 'Seat code already exists' });
      return;
    }
    throw error;
  }
});

adminRouter.delete('/seats/:seatId', async (req, res) => {
  const seat = await ownSeat(req, res);
  if (!seat) return;
  // 空席のときだけ削除する。条件付き DELETE なので、同時に利用開始されても利用中の席は消えない。
  // 過去のセッションは席と一緒に消えるが、利用履歴は席番号・店舗名をコピーして持つので残る。
  const deleted = await prisma.seat.deleteMany({ where: { id: seat.id, state: SeatState.VACANT } });
  if (deleted.count !== 1) {
    res.status(409).json({ message: 'Seat is in use' });
    return;
  }
  emitLayoutChanged(seat.storeId);
  res.status(204).end();
});

/**
 * 配置図エディタの保存。フロアの広さと全席の位置をまとめて書き換える。
 * 位置だけを変えるので、利用中・離席中の席も動かせる（利用状態には触れない）。
 */
const layoutSchema = z.object({
  width: z.number().int().min(200).max(2000),
  height: z.number().int().min(120).max(2000),
  seats: z
    .array(z.object({ id: z.string().min(1), x: z.number().int().min(0).max(2000), y: z.number().int().min(0).max(2000) }))
    .max(500),
});

adminRouter.put('/store/layout', async (req, res) => {
  const parsed = layoutSchema.safeParse(req.body);
  if (!parsed.success) return invalid(res, parsed.error);
  const { width, height, seats } = parsed.data;
  const id = storeId(req);
  const store = await prisma.store.findUniqueOrThrow({ where: { id }, include: { seats: { select: { id: true } } } });
  const own = new Set(store.seats.map((s) => s.id));
  if (seats.some((s) => !own.has(s.id)) || new Set(seats.map((s) => s.id)).size !== seats.length) {
    res.status(400).json({ message: 'Unknown seat' });
    return;
  }
  if (seats.some((s) => s.x >= width || s.y >= height)) {
    res.status(400).json({ message: 'Seat outside the floor' });
    return;
  }
  // 背景画像など、ほかの配置情報は残す
  let layout: Record<string, unknown> = {};
  try {
    layout = JSON.parse(store.layoutJson) ?? {};
  } catch {
    layout = {};
  }
  await prisma.$transaction([
    prisma.store.update({ where: { id }, data: { layoutJson: JSON.stringify({ ...layout, width, height }) } }),
    ...seats.map((s) => prisma.seat.update({ where: { id: s.id }, data: { x: s.x, y: s.y } })),
  ]);
  emitLayoutChanged(id);
  res.json({ width, height, seats: seats.length });
});

/** 席に貼るQRコード（席ごと）。 */
adminRouter.get('/store/seat-qr', async (req, res) => {
  const store = await prisma.store.findUniqueOrThrow({
    where: { id: storeId(req) },
    include: { wifiNetworks: { select: { id: true, name: true }, orderBy: { name: 'asc' } }, seats: { orderBy: { code: 'asc' } } },
  });
  res.json({
    storeId: store.id,
    entryOpenTime: store.entryOpenTime,
    entryCloseTime: store.entryCloseTime,
    wifiNetworks: store.wifiNetworks,
    seats: store.seats.map((s) => ({ id: s.id, code: s.code, type: s.type, capacity: s.capacity, token: createSeatQrToken(s.id) })),
  });
});

// ---- 入店設定 ----

async function entrySettingsPayload(id: string, clientIp: string | undefined) {
  const store = await prisma.store.findUniqueOrThrow({ where: { id }, include: { wifiNetworks: { orderBy: { name: 'asc' } } } });
  return {
    storeId: store.id,
    entryOpenTime: store.entryOpenTime,
    entryCloseTime: store.entryCloseTime,
    wifiNetworks: store.wifiNetworks.map((w) => ({ id: w.id, name: w.name })),
    // 設定作業用: この端末の接続元IPと、この店舗のWi-Fiのどれから接続しているか
    clientIp: clientIp ? normalizeIp(clientIp) : null,
    clientWifiName: store.wifiNetworks.find((w) => isOnStoreNetwork(clientIp, splitNetworks(w.addresses)))?.name ?? null,
  };
}

const entrySettingsSchema = z
  .object({
    entryOpenTime: z.string().refine(isValidTime, 'HH:MM').nullable(),
    entryCloseTime: z.string().refine(isValidTime, 'HH:MM').nullable(),
  })
  .refine((v) => (v.entryOpenTime === null) === (v.entryCloseTime === null), {
    message: '開始・終了は両方指定するか、両方空にしてください',
  });

adminRouter.get('/store/entry-settings', async (req, res) => {
  res.json(await entrySettingsPayload(storeId(req), req.ip));
});

adminRouter.put('/store/entry-settings', async (req, res) => {
  const parsed = entrySettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ message: 'Invalid entry settings', issues: parsed.error.issues.map((i) => i.message) });
    return;
  }
  await prisma.store.update({
    where: { id: storeId(req) },
    data: { entryOpenTime: parsed.data.entryOpenTime, entryCloseTime: parsed.data.entryCloseTime },
  });
  res.json(await entrySettingsPayload(storeId(req), req.ip));
});

// ---- 店舗Wi-Fi ----

const wifiSchema = z.object({
  name: z.string().trim().min(1).max(40),
  addresses: z
    .array(z.string().trim().refine(isValidNetwork, 'IPアドレスまたはCIDR'))
    .min(1)
    .max(20),
});

function wifiPayload(w: { id: string; name: string; addresses: string }, clientIp?: string) {
  const addresses = splitNetworks(w.addresses);
  return {
    id: w.id,
    name: w.name,
    addresses,
    // この端末が今このWi-Fiの回線から接続しているか（登録内容の確認用）
    includesClient: isOnStoreNetwork(clientIp, addresses),
  };
}

async function ownWifi(req: Request, res: Response) {
  const wifi = await prisma.wifiNetwork.findFirst({ where: { id: String(req.params.wifiId), storeId: storeId(req) } });
  if (!wifi) res.status(404).json({ message: 'Wi-Fi not found' });
  return wifi;
}

adminRouter.get('/wifi', async (req, res) => {
  const items = await prisma.wifiNetwork.findMany({ where: { storeId: storeId(req) }, orderBy: { name: 'asc' } });
  res.json({
    clientIp: req.ip ? normalizeIp(req.ip) : null,
    networks: items.map((w) => wifiPayload(w, req.ip)),
  });
});

adminRouter.post('/wifi', async (req, res) => {
  const parsed = wifiSchema.safeParse(req.body);
  if (!parsed.success) return invalid(res, parsed.error);
  try {
    const wifi = await prisma.wifiNetwork.create({
      data: { storeId: storeId(req), name: parsed.data.name, addresses: [...new Set(parsed.data.addresses)].join(',') },
    });
    res.status(201).json(wifiPayload(wifi, req.ip));
  } catch (error) {
    if (isUniqueViolation(error)) {
      res.status(409).json({ message: 'Wi-Fi name already used' });
      return;
    }
    throw error;
  }
});

adminRouter.patch('/wifi/:wifiId', async (req, res) => {
  const parsed = wifiSchema.safeParse(req.body);
  if (!parsed.success) return invalid(res, parsed.error);
  const existing = await ownWifi(req, res);
  if (!existing) return;
  try {
    const wifi = await prisma.wifiNetwork.update({
      where: { id: existing.id },
      data: { name: parsed.data.name, addresses: [...new Set(parsed.data.addresses)].join(',') },
    });
    res.json(wifiPayload(wifi, req.ip));
  } catch (error) {
    if (isUniqueViolation(error)) {
      res.status(409).json({ message: 'Wi-Fi name already used' });
      return;
    }
    throw error;
  }
});

adminRouter.delete('/wifi/:wifiId', async (req, res) => {
  const existing = await ownWifi(req, res);
  if (!existing) return;
  await prisma.wifiNetwork.delete({ where: { id: existing.id } });
  res.status(204).end();
});
