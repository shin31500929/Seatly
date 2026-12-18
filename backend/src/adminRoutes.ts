import { Router } from 'express';
import { Prisma, Role, SeatState, SeatType } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from './lib/prisma.js';
import { getSocket } from './socket.js';
import { displayName, nameKey } from './customerAuth.js';
import { createSeatQrToken, isOnStoreNetwork, isValidNetwork, normalizeIp, splitNetworks } from './entryAuth.js';

/**
 * 管理者コンソール用 API（/api/admin 配下、ADMIN のみ。認証・権限は app.ts で付与）。
 * - 店舗: 追加・名前変更・削除（席が残っている店舗は削除不可）
 * - 座席: 追加・編集・削除（利用中/離席中の席は削除不可）
 * - アカウント: 一覧・作成・名前/権限/パスワード変更
 * - 店舗Wi-Fi: 登録・編集・削除（どの店舗で使うかは入店設定で選ぶ）
 */
export const adminRouter = Router();

const DEFAULT_LAYOUT = JSON.stringify({ width: 360, height: 400 });

function isUniqueViolation(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

function invalid(res: import('express').Response, error: z.ZodError) {
  res.status(400).json({ message: 'Invalid input', issues: error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
}

/** 座席の配置が変わったことを各画面に知らせる（座席マップを読み直してもらう）。 */
function emitLayoutChanged(storeId: string) {
  getSocket().emit('store:layout-changed', { storeId });
}

// ---- 店舗 ----

const storeSchema = z.object({ name: z.string().trim().min(1).max(40) });

adminRouter.post('/stores', async (req, res) => {
  const parsed = storeSchema.safeParse(req.body);
  if (!parsed.success) return invalid(res, parsed.error);
  const store = await prisma.store.create({ data: { name: parsed.data.name, layoutJson: DEFAULT_LAYOUT } });
  res.status(201).json({ id: store.id, name: store.name });
});

adminRouter.patch('/stores/:storeId', async (req, res) => {
  const parsed = storeSchema.safeParse(req.body);
  if (!parsed.success) return invalid(res, parsed.error);
  const storeId = String(req.params.storeId);
  const updated = await prisma.store.updateMany({ where: { id: storeId }, data: { name: parsed.data.name } });
  if (updated.count !== 1) {
    res.status(404).json({ message: 'Store not found' });
    return;
  }
  res.json({ id: storeId, name: parsed.data.name });
});

adminRouter.delete('/stores/:storeId', async (req, res) => {
  const storeId = String(req.params.storeId);
  const store = await prisma.store.findUnique({ where: { id: storeId }, include: { _count: { select: { seats: true } } } });
  if (!store) {
    res.status(404).json({ message: 'Store not found' });
    return;
  }
  if (store._count.seats > 0) {
    res.status(409).json({ message: 'Store has seats' });
    return;
  }
  await prisma.store.delete({ where: { id: storeId } });
  res.status(204).end();
});

// ---- 座席 ----

const seatSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{1,10}$/, '英数字とハイフン10文字まで'),
  type: z.nativeEnum(SeatType),
  x: z.number().int().min(0).max(2000),
  y: z.number().int().min(0).max(2000),
});

adminRouter.post('/stores/:storeId/seats', async (req, res) => {
  const parsed = seatSchema.safeParse(req.body);
  if (!parsed.success) return invalid(res, parsed.error);
  const storeId = String(req.params.storeId);
  const store = await prisma.store.findUnique({ where: { id: storeId } });
  if (!store) {
    res.status(404).json({ message: 'Store not found' });
    return;
  }
  try {
    const seat = await prisma.seat.create({ data: { storeId, ...parsed.data } });
    emitLayoutChanged(storeId);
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
  const seatId = String(req.params.seatId);
  const seat = await prisma.seat.findUnique({ where: { id: seatId } });
  if (!seat) {
    res.status(404).json({ message: 'Seat not found' });
    return;
  }
  try {
    // 利用中の席でも席番号・種類・位置は変えられる（利用状態には触れない）
    const updated = await prisma.seat.update({ where: { id: seatId }, data: parsed.data });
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

adminRouter.put('/stores/:storeId/layout', async (req, res) => {
  const parsed = layoutSchema.safeParse(req.body);
  if (!parsed.success) return invalid(res, parsed.error);
  const { width, height, seats } = parsed.data;
  const storeId = String(req.params.storeId);
  const store = await prisma.store.findUnique({ where: { id: storeId }, include: { seats: { select: { id: true } } } });
  if (!store) {
    res.status(404).json({ message: 'Store not found' });
    return;
  }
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
    prisma.store.update({ where: { id: storeId }, data: { layoutJson: JSON.stringify({ ...layout, width, height }) } }),
    ...seats.map((s) => prisma.seat.update({ where: { id: s.id }, data: { x: s.x, y: s.y } })),
  ]);
  emitLayoutChanged(storeId);
  res.json({ width, height, seats: seats.length });
});

/** 席に貼るQRコード（席ごと）。印刷は管理者だけが行う。 */
adminRouter.get('/stores/:storeId/seat-qr', async (req, res) => {
  const storeId = String(req.params.storeId);
  const store = await prisma.store.findUnique({
    where: { id: storeId },
    include: { wifiNetworks: { select: { id: true, name: true }, orderBy: { name: 'asc' } }, seats: { orderBy: { code: 'asc' } } },
  });
  if (!store) {
    res.status(404).json({ message: 'Store not found' });
    return;
  }
  res.json({
    storeId: store.id,
    entryOpenTime: store.entryOpenTime,
    entryCloseTime: store.entryCloseTime,
    wifiNetworks: store.wifiNetworks,
    seats: store.seats.map((s) => ({ id: s.id, code: s.code, type: s.type, token: createSeatQrToken(s.id) })),
  });
});

adminRouter.delete('/seats/:seatId', async (req, res) => {
  const seatId = String(req.params.seatId);
  const seat = await prisma.seat.findUnique({ where: { id: seatId } });
  if (!seat) {
    res.status(404).json({ message: 'Seat not found' });
    return;
  }
  // 空席のときだけ削除する。条件付き DELETE なので、同時に利用開始されても利用中の席は消えない。
  // 過去のセッションは席と一緒に消えるが、利用履歴は席番号・店舗名をコピーして持つので残る。
  const deleted = await prisma.seat.deleteMany({ where: { id: seatId, state: SeatState.VACANT } });
  if (deleted.count !== 1) {
    res.status(409).json({ message: 'Seat is in use' });
    return;
  }
  emitLayoutChanged(seat.storeId);
  res.status(204).end();
});

// ---- アカウント ----

const userSelect = {
  id: true,
  email: true,
  name: true,
  birthDate: true,
  role: true,
  createdAt: true,
  /** 店員の担当店舗 */
  store: { select: { id: true, name: true } },
} as const;

/** 担当店舗は店員だけが持つ。存在しない店舗なら false。 */
async function storeExists(storeId: string | null | undefined): Promise<boolean> {
  if (!storeId) return true;
  return (await prisma.store.count({ where: { id: storeId } })) === 1;
}

adminRouter.get('/users', async (req, res) => {
  const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
  const role = typeof req.query.role === 'string' && req.query.role in Role ? (req.query.role as Role) : undefined;
  const users = await prisma.user.findMany({
    where: {
      ...(role ? { role } : {}),
      ...(q ? { OR: [{ email: { contains: q } }, { name: { contains: q } }] } : {}),
    },
    select: userSelect,
    // 管理者→店員→利用者の順（enum名の辞書順と一致）、その中は新しい順
    orderBy: [{ role: 'asc' }, { createdAt: 'desc' }],
    take: 100,
  });
  res.json(users);
});

const password = z.string().min(8).max(72);
const createUserSchema = z.object({
  name: z.string().trim().min(1).max(40),
  email: z.string().trim().toLowerCase().email().max(254),
  password,
  role: z.nativeEnum(Role),
  /** 店員の担当店舗（店員以外は無視） */
  storeId: z.string().min(1).nullable().optional(),
});

adminRouter.post('/users', async (req, res) => {
  const parsed = createUserSchema.safeParse(req.body);
  if (!parsed.success) return invalid(res, parsed.error);
  const { password: plain, storeId, ...data } = parsed.data;
  if (!(await storeExists(storeId))) {
    res.status(400).json({ message: 'Unknown store' });
    return;
  }
  try {
    const user = await prisma.user.create({
      data: { ...data, storeId: data.role === Role.STAFF ? (storeId ?? null) : null, passwordHash: await bcrypt.hash(plain, 10) },
      select: userSelect,
    });
    res.status(201).json(user);
  } catch (error) {
    if (isUniqueViolation(error)) {
      res.status(409).json({ message: 'Email already registered' });
      return;
    }
    throw error;
  }
});

const updateUserSchema = z.object({
  name: z.string().trim().min(1).max(40).optional(),
  role: z.nativeEnum(Role).optional(),
  password: password.optional(),
  /** 店員の担当店舗。null で未設定に戻す */
  storeId: z.string().min(1).nullable().optional(),
});

adminRouter.patch('/users/:userId', async (req, res) => {
  const parsed = updateUserSchema.safeParse(req.body);
  if (!parsed.success) return invalid(res, parsed.error);
  const userId = String(req.params.userId);
  // 自分の権限は変えられない（管理者が誰もいなくなるのを防ぐ）
  if (userId === req.authUser!.id && parsed.data.role && parsed.data.role !== Role.ADMIN) {
    res.status(400).json({ message: 'Cannot change your own role' });
    return;
  }
  const exists = await prisma.user.findUnique({ where: { id: userId } });
  if (!exists) {
    res.status(404).json({ message: 'User not found' });
    return;
  }
  const { password: plain, storeId, ...data } = parsed.data;
  const nextRole = data.role ?? exists.role;
  if (storeId !== undefined && storeId !== null && nextRole !== Role.STAFF) {
    res.status(400).json({ message: 'Only staff have a store' });
    return;
  }
  if (!(await storeExists(storeId))) {
    res.status(400).json({ message: 'Unknown store' });
    return;
  }
  const customerLogin = exists.birthDate !== null && exists.email === null;
  // メールアドレスのない（生年月日でログインする）お客さまは店員・管理者にできない
  if (customerLogin && data.role && data.role !== Role.USER) {
    res.status(400).json({ message: 'Customer account has no email' });
    return;
  }
  // お客さまはパスワードを持たない（フルネーム＋生年月日でログイン）
  if (customerLogin && plain) {
    res.status(400).json({ message: 'Customer account has no password' });
    return;
  }
  try {
    const user = await prisma.user.update({
      where: { id: userId },
      data: {
        ...data,
        // 店員でなくなったら担当店舗も外す
        ...(nextRole !== Role.STAFF ? { storeId: null } : storeId !== undefined ? { storeId } : {}),
        // お客さまの名前を変えたら照合用の名前も変える
        ...(data.name && customerLogin ? { name: displayName(data.name), nameKey: nameKey(data.name) } : {}),
        ...(plain ? { passwordHash: await bcrypt.hash(plain, 10) } : {}),
      },
      select: userSelect,
    });
    res.json(user);
  } catch (error) {
    if (isUniqueViolation(error)) {
      res.status(409).json({ message: 'Already registered' });
      return;
    }
    throw error;
  }
});

// ---- 店舗Wi-Fi ----

const wifiSchema = z.object({
  name: z.string().trim().min(1).max(40),
  addresses: z
    .array(z.string().trim().refine(isValidNetwork, 'IPアドレスまたはCIDR'))
    .min(1)
    .max(20),
});

function wifiPayload(w: { id: string; name: string; addresses: string; stores?: { id: string; name: string }[] }, clientIp?: string) {
  const addresses = splitNetworks(w.addresses);
  return {
    id: w.id,
    name: w.name,
    addresses,
    stores: (w.stores ?? []).map((s) => ({ id: s.id, name: s.name })),
    // この端末が今このWi-Fiの回線から接続しているか（登録内容の確認用）
    includesClient: isOnStoreNetwork(clientIp, addresses),
  };
}

adminRouter.get('/wifi', async (req, res) => {
  const items = await prisma.wifiNetwork.findMany({ include: { stores: true }, orderBy: { name: 'asc' } });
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
      data: { name: parsed.data.name, addresses: [...new Set(parsed.data.addresses)].join(',') },
      include: { stores: true },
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
  const wifiId = String(req.params.wifiId);
  if (!(await prisma.wifiNetwork.findUnique({ where: { id: wifiId } }))) {
    res.status(404).json({ message: 'Wi-Fi not found' });
    return;
  }
  try {
    const wifi = await prisma.wifiNetwork.update({
      where: { id: wifiId },
      data: { name: parsed.data.name, addresses: [...new Set(parsed.data.addresses)].join(',') },
      include: { stores: true },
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
  const wifiId = String(req.params.wifiId);
  const deleted = await prisma.wifiNetwork.deleteMany({ where: { id: wifiId } });
  if (deleted.count !== 1) {
    res.status(404).json({ message: 'Wi-Fi not found' });
    return;
  }
  res.status(204).end();
});
