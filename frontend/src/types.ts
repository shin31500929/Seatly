export type Role = 'USER' | 'STAFF' | 'ADMIN';
export type SeatState = 'VACANT' | 'IN_USE' | 'AWAY';
export type SeatType = 'COUNTER' | 'SOFA2';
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
  seat: Seat;
  store: { id: string; name: string };
};

export type CurrentSession = {
  session: Session | null;
  limits: { usageMinutes: number; awayMinutes: number };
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
  COUNTER: 'カウンター',
  SOFA2: 'ソファ(2名)',
};

export const ROLE_LABEL: Record<Role, string> = {
  USER: '利用者',
  STAFF: '店員',
  ADMIN: '管理者',
};

export type AdminUser = {
  id: string;
  email: string;
  name: string;
  role: Role;
  createdAt: string;
};

export type StaffSeatSession = {
  id: string;
  state: 'ACTIVE' | 'AWAY';
  peopleCount: number;
  startedAt: string;
  awayStartedAt: string | null;
  userName: string;
};

export type StaffSeat = Seat & { session: StaffSeatSession | null };

export type StaffSeats = {
  seats: StaffSeat[];
  limits: { usageMinutes: number; awayMinutes: number };
};
