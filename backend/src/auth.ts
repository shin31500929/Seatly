import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { Role } from '@prisma/client';
import { config } from './config.js';
import { prisma } from './lib/prisma.js';

/** どの画面からログインしたか。店舗アカウントは店員画面・管理画面のどちらからも入れるが、トークンは画面ごと。 */
export type Portal = 'user' | 'staff' | 'admin';

export type AuthUser = { id: string; role: Role; name: string; portal: Portal };

declare module 'express-serve-static-core' {
  interface Request {
    authUser?: AuthUser;
    /** requireStore を通った店舗アカウントの店舗ID */
    storeId?: string;
  }
}

export function signJwt(user: AuthUser): string {
  return jwt.sign(user, config.jwtSecret, { expiresIn: '12h' });
}

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header?.startsWith('Bearer ')) {
    res.status(401).json({ message: 'Unauthorized' });
    return;
  }

  try {
    req.authUser = jwt.verify(header.slice(7), config.jwtSecret) as AuthUser;
    next();
  } catch {
    res.status(401).json({ message: 'Invalid token' });
  }
}

/**
 * 店舗アカウント用の画面のチェック。DB の現在のアカウントで判定し、その店舗IDを req.storeId に入れる。
 * portals はそのAPIを使える画面。店員画面でログインしたトークンでは管理画面のAPIは使えない
 * （店頭の端末で店員画面を開いたままでも、管理画面にはパスワードの入力が要る）。
 */
export function requireStore(...portals: Portal[]) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (!req.authUser || !portals.includes(req.authUser.portal)) {
      res.status(403).json({ message: 'Forbidden' });
      return;
    }
    const current = await prisma.user.findUnique({ where: { id: req.authUser.id }, select: { role: true, storeId: true } });
    if (!current || current.role !== Role.STORE || !current.storeId) {
      res.status(403).json({ message: 'Forbidden' });
      return;
    }
    req.storeId = current.storeId;
    next();
  };
}
