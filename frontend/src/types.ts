/** USER = お客さま、STORE = 店舗アカウント（1店舗に1つ） */
export type Role = 'USER' | 'STORE';
export type SeatState = 'VACANT' | 'IN_USE' | 'AWAY';
export type SeatType = 'COUNTER' | 'TABLE' | 'TERRACE';
export type SessionState = 'ACTIVE' | 'AWAY' | 'ENDED' | 'FORCE_ENDED';
export type Gender = 'MALE' | 'FEMALE' | 'OTHER' | 'NO_ANSWER';
export type Rarity = 'COMMON' | 'RARE' | 'ULTRA_RARE';

export type Store = {
  id: string;
  name: string;
  layoutJson: { width?: number; height?: number };
  congestionRate: number;
  totalSeats: number;
};

export type Seat = {
  id: string;
  storeId: string;
  code: string;
  type: SeatType;
  /** テラス席の人数（ほかの種類は null） */
  capacity?: number | null;
  state: SeatState;
  x: number;
  y: number;
};

export type Session = {
  id: string;
  seatId: string;
  storeId: string;
  state: SessionState;
  peopleCount: number;
  startedAt: string;
  awayStartedAt: string | null;
  endedAt: string | null;
  extensionCount: number;
  extendedMinutes: number;
  seat: Seat;
  /** グループで確保しているすべての席（代表の席を含む） */
  heldSeats?: Seat[];
  store: { id: string; name: string };
};

/** セッションが確保している席。QRを読み取った席を先頭にする。 */
export function sessionSeats(session: Pick<Session, 'seat' | 'heldSeats'>): Seat[] {
  const others = (session.heldSeats ?? []).filter((s) => s.id !== session.seat.id).sort((a, b) => a.code.localeCompare(b.code));
  return [session.seat, ...others];
}

export type SessionLimits = {
  usageMinutes: number;
  awayMinutes: number;
  /** 1回の延長で増える分数・延長できる回数・残り何分から延長できるか */
  extensionMinutes: number;
  maxExtensions: number;
  extendWindowMinutes: number;
};

export type CurrentSession = {
  session: Session | null;
  limits: SessionLimits;
};

export type StampDesign = {
  id: string;
  title: string;
  imageEmoji: string;
  rarity: Rarity;
  seasonTag: string | null;
};

export type StampAcquisition = {
  id: string;
  acquiredAt: string;
  stamp: StampDesign;
};

export type UsageHistory = {
  id: string;
  seatCode: string;
  storeName: string;
  startedAt: string;
  endedAt: string;
  forced: boolean;
};

export type AppNotification = {
  id: string;
  kind: string;
  message: string;
  createdAt: string;
};

export const RARITY_LABEL: Record<Rarity, string> = {
  COMMON: 'ノーマル',
  RARE: 'レア',
  ULTRA_RARE: 'ウルトラレア',
};

export const SEAT_STATE_LABEL: Record<SeatState, string> = {
  VACANT: '空席',
  IN_USE: '利用中',
  AWAY: '離席中',
};

export const SEAT_TYPE_LABEL: Record<SeatType, string> = {
  COUNTER: 'カウンター(1名)',
  TABLE: 'テーブル(2名)',
  TERRACE: 'テラス',
};

/** テラス席に設定できる人数の上限（backend の MAX_TERRACE_CAPACITY と同じ）。 */
export const MAX_TERRACE_CAPACITY = 8;

/** 席の定員。カウンターは1名、テーブルは2名、テラスは席ごとの人数（未設定なら2名）。backend の seatCapacity と同じ。 */
export function seatCapacity(seat: { type: SeatType; capacity?: number | null }): number {
  if (seat.type === 'COUNTER') return 1;
  if (seat.type === 'TERRACE' && seat.capacity) return seat.capacity;
  return 2;
}

/** 席の種類と人数の表示。例: 「カウンター(1名)」「テラス(6名)」 */
export function seatTypeLabel(seat: { type: SeatType; capacity?: number | null }): string {
  if (seat.type === 'TERRACE') return `テラス(${seatCapacity(seat)}名)`;
  return SEAT_TYPE_LABEL[seat.type];
}

/** 人数に対して確保できる席の定員の合計: 人数以上、人数以上の最初の偶数まで。 */
export function capacityRangeFor(peopleCount: number): { min: number; max: number } {
  return { min: peopleCount, max: peopleCount % 2 === 0 ? peopleCount : peopleCount + 1 };
}

/** 確保する席が人数に合うか。1席だけなら定員が人数以上でよい（backend の seatsFitParty と同じ）。 */
export function seatsFitParty(capacities: number[], peopleCount: number): boolean {
  const total = capacities.reduce((sum, c) => sum + c, 0);
  const range = capacityRangeFor(peopleCount);
  if (total < range.min) return false;
  return total <= range.max || capacities.length === 1;
}

/** GET /api/admin/store: ログイン中の店舗アカウントの店舗 */
export type AdminStore = {
  id: string;
  name: string;
  layoutJson: Store['layoutJson'];
  loginId: string | null;
};

export type StaffSeatSession = {
  id: string;
  state: 'ACTIVE' | 'AWAY';
  peopleCount: number;
  startedAt: string;
  awayStartedAt: string | null;
  extendedMinutes: number;
  /** グループで確保している席すべての番号 */
  seatCodes: string[];
};

export type StaffSeat = Seat & { session: StaffSeatSession | null };

export type StaffSeats = {
  /** この店員の担当店舗 */
  store: Pick<Store, 'id' | 'name' | 'layoutJson'>;
  seats: StaffSeat[];
  limits: SessionLimits;
};
