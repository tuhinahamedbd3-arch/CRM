import type { NextFunction, Request, Response } from 'express';
import { adminAuth } from '../lib/firebase-admin.ts';
import { getOrCreateUser } from '../db/users.ts';
import { REQUIRE_LOGIN } from '../lib/authConfig.ts';
import { verifyExtensionToken } from '../server/crypto.ts';
import type { StaffUser } from '../types/crm.ts';

declare global {
  namespace Express {
    interface Request {
      staffUser?: StaffUser;
    }
  }
}

function extractToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (header?.startsWith('Bearer ')) {
    return header.slice(7).trim();
  }
  // Allow EventSource / preview links to pass token via query param cleanly
  if (typeof req.query.token === 'string' && req.query.token.trim()) {
    return req.query.token.trim();
  }
  return null;
}

async function attachOpenAccessUser(req: Request): Promise<void> {
  try {
    const dbUser = await getOrCreateUser(
      'open_access_staff',
      'workspace@crm.local',
      'CRM Workspace'
    );
    req.staffUser = {
      uid: dbUser.uid,
      email: dbUser.email,
      displayName: dbUser.displayName,
      role: 'admin',
    };
  } catch {
    req.staffUser = {
      uid: 'open_access_staff',
      email: 'workspace@crm.local',
      displayName: 'CRM Workspace',
      role: 'admin',
    };
  }
}

export async function requireAuth(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const token = extractToken(req);
  if (!token) {
    if (!REQUIRE_LOGIN) {
      await attachOpenAccessUser(req);
      next();
      return;
    }
    res.status(401).json({ error: 'Authentication required. Please sign in.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    const email = decoded.email || `${decoded.uid}@staff.local`;
    const dbUser = await getOrCreateUser(decoded.uid, email, decoded.name);
    req.staffUser = {
      uid: dbUser.uid,
      email: dbUser.email,
      displayName: dbUser.displayName,
      role: dbUser.role === 'admin' ? 'admin' : 'staff',
    };
    next();
  } catch {
    if (!REQUIRE_LOGIN) {
      await attachOpenAccessUser(req);
      next();
      return;
    }
    res.status(401).json({ error: 'Invalid or expired authentication session.' });
  }
}

export async function requireAuthOrExtension(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const token = extractToken(req);
  if (!token) {
    if (!REQUIRE_LOGIN) {
      return requireAuth(req, res, next);
    }
    res.status(401).json({ error: 'Bearer token required for autofill API.' });
    return;
  }

  if (token.startsWith('ext_')) {
    const extPayload = verifyExtensionToken(token);
    if (!extPayload) {
      res.status(401).json({ error: 'Invalid or expired Phase-2 extension token.' });
      return;
    }
    req.staffUser = {
      uid: extPayload.uid,
      email: extPayload.email,
      displayName: 'Autofill Extension',
      role: extPayload.role,
    };
    next();
    return;
  }

  return requireAuth(req, res, next);
}

export function requireAdmin(
  req: Request,
  res: Response,
  next: NextFunction
): void {
  if (!req.staffUser) {
    res.status(401).json({ error: 'Authentication required.' });
    return;
  }
  if (req.staffUser.role !== 'admin') {
    res.status(403).json({ error: 'Admin privileges required for this action.' });
    return;
  }
  next();
}
