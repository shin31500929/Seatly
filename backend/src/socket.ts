import { Server as HttpServer } from 'node:http';
import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import type { AuthUser } from './auth.js';
import { config } from './config.js';

let io: Server | undefined;

/** 利用者ごとの通知を送るルーム名。 */
export function userRoom(userId: string): string {
  return `user:${userId}`;
}

export function initSocket(server: HttpServer): Server {
  io = new Server(server, {
    cors: { origin: '*' },
  });
  // 座席の変化は全員に配信する。ログイン中の接続（handshake.auth.token）は本人用ルームにも入れ、
  // 期限通知などその人宛てのイベントを届ける。
  io.on('connection', (socket) => {
    const token: unknown = socket.handshake.auth?.token;
    if (typeof token !== 'string') return;
    try {
      const user = jwt.verify(token, config.jwtSecret) as AuthUser;
      void socket.join(userRoom(user.id));
    } catch {
      // 無効なトークンでも座席の配信は受け取れる（本人宛ての通知だけ届かない）
    }
  });
  return io;
}

export function getSocket(): Server {
  if (!io) {
    throw new Error('Socket.IO is not initialized');
  }
  return io;
}
