import { execSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// テスト専用の SQLite ファイルを毎回作り直してからスキーマを反映する
export default function setup(): void {
  const dbPath = fileURLToPath(new URL('./prisma/test.db', import.meta.url));
  rmSync(dbPath, { force: true });
  rmSync(`${dbPath}-journal`, { force: true });
  execSync('npx prisma db push --skip-generate', {
    env: { ...process.env, DATABASE_URL: `file:${dbPath}` },
    stdio: 'ignore',
  });
}
