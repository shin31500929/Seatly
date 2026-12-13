import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// テストは専用の SQLite ファイル（prisma/test.db）を使い、開発用 DB には触れない
const testDbUrl = `file:${fileURLToPath(new URL('./prisma/test.db', import.meta.url))}`;

export default defineConfig({
  test: {
    env: { DATABASE_URL: testDbUrl },
    globalSetup: ['./vitest.globalSetup.ts'],
    // 同じ DB ファイルを共有するため、テストファイルは直列に実行する
    fileParallelism: false,
  },
});
