import { PrismaClient, Rarity, Role, SeatType } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { createSeatQrToken } from '../src/entryAuth.js';

const prisma = new PrismaClient();

const stampSeeds = [
  { title: 'クラシックロゴ', imageEmoji: '☕', rarity: Rarity.COMMON, weight: 70 },
  { title: 'ラテアート', imageEmoji: '🫖', rarity: Rarity.RARE, weight: 25 },
  { title: 'ゴールデンビーンズ', imageEmoji: '✨', rarity: Rarity.ULTRA_RARE, weight: 5 },
];

async function main() {
  const passwordHash = await bcrypt.hash('password123', 10);

  await prisma.user.upsert({
    where: { nameKey_birthDate: { nameKey: '山田花子', birthDate: '1990-01-01' } },
    update: {},
    // デモ利用者: フルネーム「山田 花子」・生年月日 1990-01-01 でログイン
    create: { name: '山田 花子', nameKey: '山田花子', birthDate: '1990-01-01', role: Role.USER },
  });
  await prisma.user.upsert({
    where: { email: 'staff@tullys.local' },
    update: {},
    create: { email: 'staff@tullys.local', passwordHash, role: Role.STAFF, name: '店員' },
  });
  await prisma.user.upsert({
    where: { email: 'admin@tullys.local' },
    update: {},
    create: { email: 'admin@tullys.local', passwordHash, role: Role.ADMIN, name: '管理者' },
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
        connectOrCreate: {
          where: { name: '開発用（localhost/LAN）' },
          create: { name: '開発用（localhost/LAN）', addresses: '127.0.0.1,::1,10.0.0.0/8,172.16.0.0/12,192.168.0.0/16' },
        },
      },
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
  // デモ店員の担当店舗（店員画面はこの店舗だけを表示する）
  await prisma.user.updateMany({ where: { email: 'staff@tullys.local', storeId: null }, data: { storeId: store.id } });

  for (const seed of stampSeeds) {
    await prisma.stampDesign.upsert({
      where: { id: `${seed.rarity}-${seed.title}` },
      update: {},
      create: { id: `${seed.rarity}-${seed.title}`, ...seed },
    });
  }

  if (!store.seats.length) {
    throw new Error('Seat seed failed');
  }

  const frontendUrl = process.env.CORS_ORIGIN?.split(',')[0] ?? 'http://localhost:5173';
  console.log(`席のQRコードの読み取り先 (${store.name}):`);
  for (const seat of [...store.seats].sort((a, b) => a.code.localeCompare(b.code))) {
    console.log(`  ${seat.code}: ${frontendUrl}/?entry=${encodeURIComponent(createSeatQrToken(seat.id))}`);
  }
  console.log('※開発用に localhost/LAN からの接続を店舗Wi-Fiとして登録しています（管理画面の「Wi-Fi」と店員画面の「入店設定」で変更可）。');
}

main().finally(() => prisma.$disconnect());
