import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { Role } from '@prisma/client';
import { config } from './config.js';
import { prisma } from './lib/prisma.js';

export type AuthUser = { id: string; role: Role; email: string | null; name: string };

declare module 'express-serve-static-core' {
  interface Request {
    authUser?: AuthUser;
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
 * 権限チェック。トークン内のロールではなく DB の現在のロールで判定するので、
 * 管理者が権限を外した店員はトークンの期限を待たずに店員画面を使えなくなる。
 */
export function requireRole(...roles: Role[]) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    if (!req.authUser) {
      res.status(403).json({ message: 'Forbidden' });
      return;
    }
    const current = await prisma.user.findUnique({ where: { id: req.authUser.id }, select: { role: true } });
    if (!current || !roles.includes(current.role)) {
      res.status(403).json({ message: 'Forbidden' });
      return;
    }
    req.authUser.role = current.role;
    next();
  };
}
