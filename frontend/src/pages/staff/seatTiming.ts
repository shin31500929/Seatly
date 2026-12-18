import type { StaffSeatSession } from '../../types';

export const ALERT_MS = 10 * 60_000;

export type Timing = {
  usageLeft: number;
  awayLeft: number | null;
  /** The limit that runs out first. */
  nextLeft: number;
  nextKind: 'usage' | 'away';
  alert: boolean;
};

export function sessionTiming(
  session: StaffSeatSession,
  limits: { usageMinutes: number; awayMinutes: number },
  now: number,
): Timing {
  const usageLeft = new Date(session.startedAt).getTime() + (limits.usageMinutes + session.extendedMinutes) * 60_000 - now;
  const awayLeft =
    session.state === 'AWAY' && session.awayStartedAt
      ? new Date(session.awayStartedAt).getTime() + limits.awayMinutes * 60_000 - now
      : null;
  const awayFirst = awayLeft !== null && awayLeft < usageLeft;
  const nextLeft = awayFirst ? awayLeft : usageLeft;
  return { usageLeft, awayLeft, nextLeft, nextKind: awayFirst ? 'away' : 'usage', alert: nextLeft <= ALERT_MS };
}

/** Short label for the seat map, e.g. "残38分" or "超過". */
export function shortLeft(ms: number): string {
  if (ms <= 0) return '超過';
  return `残${Math.ceil(ms / 60_000)}分`;
}
