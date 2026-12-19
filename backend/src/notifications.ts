import { prisma } from './lib/prisma.js';
import { sendPushToUser } from './push.js';
import { getSocket, userRoom } from './socket.js';

/**
 * 利用者への通知を保存し、その人のログイン中の画面へ Socket.IO（`notification`）ですぐ届ける。
 * 通知をオンにしている端末には、画面を閉じていても届くようにプッシュ通知（Web Push）も送る。
 * 画面を開いていなかった人も、次に開いたとき GET /api/notifications/me で受け取れる。
 */
export async function notifyUser(userId: string, kind: string, message: string) {
  const notification = await prisma.notification.create({ data: { userId, kind, message } });
  getSocket().to(userRoom(userId)).emit('notification', notification);
  // プッシュサービスへの送信は待たない（店員の強制解放などの応答を遅らせないため）
  sendPushToUser(userId, kind, message).catch((err: unknown) => console.warn('プッシュ通知の送信に失敗しました', err));
  return notification;
}
