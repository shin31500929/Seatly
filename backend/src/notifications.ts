import { prisma } from './lib/prisma.js';
import { getSocket, userRoom } from './socket.js';

/**
 * 利用者への通知を保存し、その人のログイン中の画面へ Socket.IO（`notification`）ですぐ届ける。
 * 画面を開いていなかった人も、次に開いたとき GET /api/notifications/me で受け取れる。
 */
export async function notifyUser(userId: string, kind: string, message: string) {
  const notification = await prisma.notification.create({ data: { userId, kind, message } });
  getSocket().to(userRoom(userId)).emit('notification', notification);
  return notification;
}
