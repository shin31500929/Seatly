export type Role = 'USER' | 'STAFF' | 'ADMIN';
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
  TERRACE: 'テラス(2名)',
};

/** 席の定員。カウンターは1名、テーブル・テラスは2名（backend の seatCapacity と同じ）。 */
export function seatCapacity(type: SeatType): number {
  return type === 'COUNTER' ? 1 : 2;
}

/** 人数に対して確保できる席の定員の合計: 人数以上、人数以上の最初の偶数まで。 */
export function capacityRangeFor(peopleCount: number): { min: number; max: number } {
  return { min: peopleCount, max: peopleCount % 2 === 0 ? peopleCount : peopleCount + 1 };
}

export const ROLE_LABEL: Record<Role, string> = {
  USER: '利用者',
  STAFF: '店員',
  ADMIN: '管理者',
};

export type AdminUser = {
  id: string;
  /** お客さまはメールアドレスを持たない（フルネーム＋生年月日でログイン） */
  email: string | null;
  birthDate: string | null;
  name: string;
  role: Role;
  createdAt: string;
  /** 店員の担当店舗 */
  store: { id: string; name: string } | null;
};

export type StaffSeatSession = {
  id: string;
  state: 'ACTIVE' | 'AWAY';
  peopleCount: number;
  startedAt: string;
  awayStartedAt: string | null;
  extendedMinutes: number;
  userName: string;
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
