export const config = {
  port: Number(process.env.PORT ?? 3001),
  jwtSecret: process.env.JWT_SECRET ?? 'dev-secret-change-me',
  entryQrSecret: process.env.ENTRY_QR_SECRET ?? 'dev-entry-qr-secret-change-me',
  /** 店舗の受付時間を判定するタイムゾーン */
  storeTimeZone: process.env.STORE_TIMEZONE ?? 'Asia/Tokyo',
  usageLimitMinutes: 120,
  awayLimitMinutes: 30,
};
