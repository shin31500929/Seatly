import { PrismaClient, Rarity, Role, SeatType } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { createSeatQrToken } from '../src/entryAuth.js';

const prisma = new PrismaClient();

// スタンプ7種。weight は抽選の重み（合計100なので、そのまま％として読める）
const stampSeeds = [
  { title: 'クラシックロゴ', imageEmoji: '☕', rarity: Rarity.COMMON, weight: 25 },
  { title: 'チーズケーキ', imageEmoji: '🍰', rarity: Rarity.COMMON, weight: 20 },
  { title: 'チョコチップクッキー', imageEmoji: '🍪', rarity: Rarity.COMMON, weight: 20 },
  { title: 'ラテアート', imageEmoji: '🫖', rarity: Rarity.RARE, weight: 15 },
  { title: 'ハニーミルクラテ', imageEmoji: '🍯', rarity: Rarity.RARE, weight: 12 },
  { title: 'ゴールデンビーンズ', imageEmoji: '✨', rarity: Rarity.ULTRA_RARE, weight: 5 },
  { title: 'スターリーナイトカップ', imageEmoji: '🌟', rarity: Rarity.ULTRA_RARE, weight: 3 },
];

async function main() {
  const passwordHash = await bcrypt.hash('password123', 10);

  await prisma.user.upsert({
    where: { nameKey_birthDate: { nameKey: '山田花子', birthDate: '1990-01-01' } },
    update: {},
    // デモ利用者: フルネーム「山田花子」・生年月日 1990-01-01 でログイン
    create: { name: '山田花子', nameKey: '山田花子', birthDate: '1990-01-01', role: Role.USER },
  });

  const store = await prisma.store.upsert({
    where: { id: 'default-store' },
    update: {},
    create: {
      id: 'default-store',
      name: 'タリーズ渋谷店',
      layoutJson: JSON.stringify({ width: 360, height: 280, bg: '/layout/shibuya.svg' }),
      // 開発用: ローカル/LAN からの接続を「店舗Wi-Fi」とみなす。本番は店舗回線の実IPを登録すること
      wifiNetworks: {
        create: { name: '開発用（localhost/LAN）', addresses: '127.0.0.1,::1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16' },
      },
      // デモ店舗アカウント: ID shibuya / パスワード password123（店員画面・管理画面のどちらにも入れる）
      account: { create: { loginId: 'shibuya', passwordHash, role: Role.STORE, name: 'タリーズ渋谷店' } },
      seats: {
        create: [
          { code: 'C-01', type: SeatType.COUNTER, x: 32, y: 90 },
          { code: 'C-02', type: SeatType.COUNTER, x: 82, y: 90 },
          { code: 'S-01', type: SeatType.TABLE, x: 200, y: 180 },
          { code: 'S-02', type: SeatType.TABLE, x: 250, y: 180 },
          { code: 'T-01', type: SeatType.TERRACE, x: 32, y: 200 },
        ],
      },
    },
    include: { seats: true },
  });

  for (const seed of stampSeeds) {
    await prisma.stampDesign.upsert({
      where: { id: `${seed.rarity}-${seed.title}` },
      // 既存DBでも絵文字・確率を最新に合わせる（獲得済みスタンプはそのまま残る）
      update: { imageEmoji: seed.imageEmoji, weight: seed.weight, isActive: true },
      create: { id: `${seed.rarity}-${seed.title}`, ...seed },
    });
  }

  // 一覧から外したスタンプは抽選に出さない（獲得済みの分は消さずに残す）
  await prisma.stampDesign.updateMany({
    where: { id: { notIn: stampSeeds.map((seed) => `${seed.rarity}-${seed.title}`) } },
    data: { isActive: false },
  });

  if (!store.seats.length) {
    throw new Error('Seat seed failed');
  }

  const frontendUrl = process.env.CORS_ORIGIN?.split(',')[0] ?? 'http://localhost:5173';
  console.log(`席のQRコードの読み取り先 (${store.name}):`);
  for (const seat of [...store.seats].sort((a, b) => a.code.localeCompare(b.code))) {
    console.log(`  ${seat.code}: ${frontendUrl}/?entry=${encodeURIComponent(createSeatQrToken(seat.id))}`);
  }
  console.log('※開発用に localhost/LAN からの接続を店舗Wi-Fiとして登録しています（管理画面の「Wi-Fi」で変更可）。');
}

main().finally(() => prisma.$disconnect());
