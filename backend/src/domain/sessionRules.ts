import { SeatType } from '@prisma/client';
import { config } from '../config.js';

export type SessionNotice = 'usage_10' | 'usage_5' | 'usage_end' | 'away_10' | 'away_5' | 'away_end' | 'overdue';

/** 延長分を含めたそのセッションの利用時間の上限（分）。 */
export function usageLimitFor(session: { extendedMinutes: number }): number {
  return config.usageLimitMinutes + session.extendedMinutes;
}

/** 利用終了時刻。 */
export function usageEndsAt(session: { startedAt: Date; extendedMinutes: number }): Date {
  return new Date(session.startedAt.getTime() + usageLimitFor(session) * 60_000);
}

export function remainingMinutes(startedAt: Date, now: Date, maxMinutes: number): number {
  const elapsed = Math.floor((now.getTime() - startedAt.getTime()) / 60000);
  return maxMinutes - elapsed;
}

/**
 * 期限通知の判定。ちょうど10分前の1分間だけでなく「残り10分以下」の帯で判定するので、
 * 定期処理が遅れたり再起動を挟んだりして1分飛んでも通知を取りこぼさない。
 * 重複送信は Session.notified* フラグで防ぐ。
 */
export function detectUsageNotice(startedAt: Date, now: Date, extendedMinutes = 0): SessionNotice | null {
  const remain = remainingMinutes(startedAt, now, usageLimitFor({ extendedMinutes }));
  if (remain < 0) return 'overdue';
  if (remain === 0) return 'usage_end';
  if (remain <= 5) return 'usage_5';
  if (remain <= 10) return 'usage_10';
  return null;
}

export function detectAwayNotice(awayStartedAt: Date, now: Date): SessionNotice | null {
  const remain = remainingMinutes(awayStartedAt, now, config.awayLimitMinutes);
  if (remain <= 0) return 'away_end';
  if (remain <= 5) return 'away_5';
  if (remain <= 10) return 'away_10';
  return null;
}

export function seatColor(state: 'VACANT' | 'IN_USE' | 'AWAY'): 'green' | 'red' | 'yellow' {
  if (state === 'VACANT') return 'green';
  if (state === 'IN_USE') return 'red';
  return 'yellow';
}

/** テラス席に設定できる人数の上限（1グループの人数の上限と同じ）。 */
export const MAX_TERRACE_CAPACITY = 8;

/** 席の定員。カウンターは1名、テーブルは2名、テラスは席ごとに設定した人数（未設定なら2名）。 */
export function seatCapacity(seat: { type: SeatType; capacity?: number | null }): number {
  if (seat.type === SeatType.COUNTER) return 1;
  if (seat.type === SeatType.TERRACE && seat.capacity) return seat.capacity;
  return 2;
}

/**
 * 人数に対して確保できる席の定員の合計の範囲。
 * 全員が座れる数以上、かつ「人数以上の最初の偶数」まで（例: 1名→1〜2、3名→3〜4、4名→4）。
 */
export function capacityRangeFor(peopleCount: number): { min: number; max: number } {
  return { min: peopleCount, max: peopleCount % 2 === 0 ? peopleCount : peopleCount + 1 };
}

/**
 * 確保する席（定員の一覧）が人数に合うか。基本は capacityRangeFor の範囲内。
 * ただし1席だけなら、定員が人数以上であれば使える（例: 6名用テラスに4名）。
 */
export function seatsFitParty(capacities: number[], peopleCount: number): boolean {
  const total = capacities.reduce((sum, c) => sum + c, 0);
  const range = capacityRangeFor(peopleCount);
  if (total < range.min) return false;
  return total <= range.max || capacities.length === 1;
}
