/**
 * お客さまのログイン: フルネーム＋生年月日（暗証番号なし）。
 * 名前は全角/半角や空白の違いを吸収して照合する（「山田 花子」「山田　花子」「山田花子」は同じ人）。
 */
import { z } from 'zod';

/** 照合用に正規化したフルネーム（NFKC・空白除去・小文字）。 */
export function nameKey(name: string): string {
  return name.normalize('NFKC').replace(/\s+/g, '').toLowerCase();
}

/** 表示用のフルネーム（前後の空白を除き、連続する空白を1つにまとめる）。 */
export function displayName(name: string): string {
  return name.normalize('NFKC').trim().replace(/\s+/g, ' ');
}

/** 実在する日付で、1900年以降・今日以前か。 */
export function isValidBirthDate(value: string, today = new Date()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  if (date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return false;
  return y >= 1900 && date.getTime() <= today.getTime();
}

export const customerCredentialsSchema = z.object({
  name: z
    .string()
    .max(40)
    .refine((v) => nameKey(v).length > 0, '名前を入力してください'),
  birthDate: z.string().refine((v) => isValidBirthDate(v), '生年月日'),
});

export type CustomerCredentials = z.infer<typeof customerCredentialsSchema>;
