import crypto from 'node:crypto';
import type { PublicUser, StoredUser } from '../src/shared/types.ts';

export const ADMIN_USERNAME = 'FerPerGar';
export const ADMIN_USER_ID = 'user_admin_ferpergar';

const SCRYPT_KEYLEN = 64;
const SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const RATE_LIMIT_WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const RATE_LIMIT_MAX_ATTEMPTS = 25;

interface SessionRecord {
  tokenHash: string;
  userId: string;
  createdAt: number;
  expiresAt: number;
}

const sessions = new Map<string, SessionRecord>();
const loginAttempts = new Map<string, number[]>();

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function toPublicUser(user: StoredUser): PublicUser {
  return {
    id: user.id,
    username: user.username,
    displayName: user.displayName,
    color: user.color,
    role: user.role,
    mustChangePassword: user.mustChangePassword,
    active: user.active,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}

export function hashPassword(plainPassword: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plainPassword, salt, SCRYPT_KEYLEN).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(plainPassword: string, storedHash: string | null): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  if (!salt || !keyHex) return false;
  try {
    const expected = Buffer.from(keyHex, 'hex');
    const actual = crypto.scryptSync(plainPassword, salt, expected.length);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  } catch {
    return false;
  }
}

export function getEnvAdminInitialPassword(): string {
  const raw = process.env.ADMIN_INITIAL_PASSWORD;
  return typeof raw === 'string' ? raw.trim() : '';
}

export function verifyEnvAdminPassword(candidate: string): boolean {
  const expected = getEnvAdminInitialPassword();
  if (!expected) return false;
  const a = Buffer.from(candidate, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function generateOneTimePassword(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  const bytes = crypto.randomBytes(12);
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += alphabet[bytes[i] % alphabet.length];
    if (i === 3 || i === 7) out += '-';
  }
  return out;
}

export function generateInviteCode(): string {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let code = '';
  for (let i = 0; i < bytes.length; i++) {
    code += alphabet[bytes[i] % alphabet.length];
  }
  return `HOGAR-${code.slice(0, 4)}-${code.slice(4)}`;
}

export function validatePasswordStrength(password: string): string | null {
  if (typeof password !== 'string') return 'La contraseña no es válida.';
  if (password.length < 8) return 'La contraseña debe tener al menos 8 caracteres.';
  if (password.length > 128) return 'La contraseña es demasiado larga.';
  return null;
}

export function validateUsername(username: string): string | null {
  const trimmed = username.trim();
  if (trimmed.length < 3 || trimmed.length > 32) {
    return 'El nombre de usuario debe tener entre 3 y 32 caracteres.';
  }
  if (!/^[a-zA-Z0-9._-]+$/.test(trimmed)) {
    return 'El usuario solo puede contener letras, números, punto, guion y guion bajo.';
  }
  return null;
}

export function createSession(userId: string): { token: string; expiresAt: number } {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = sha256Hex(token);
  const now = Date.now();
  const expiresAt = now + SESSION_TTL_MS;
  sessions.set(tokenHash, {
    tokenHash,
    userId,
    createdAt: now,
    expiresAt,
  });
  return { token, expiresAt };
}

export function resolveSessionUserId(token: string | null | undefined): string | null {
  if (!token || typeof token !== 'string') return null;
  const tokenHash = sha256Hex(token);
  const record = sessions.get(tokenHash);
  if (!record) return null;
  if (Date.now() > record.expiresAt) {
    sessions.delete(tokenHash);
    return null;
  }
  return record.userId;
}

export function revokeSession(token: string | null | undefined): void {
  if (!token) return;
  sessions.delete(sha256Hex(token));
}

export function revokeAllUserSessions(userId: string, exceptToken?: string): void {
  const exceptHash = exceptToken ? sha256Hex(exceptToken) : null;
  for (const [hash, rec] of sessions.entries()) {
    if (rec.userId === userId && hash !== exceptHash) {
      sessions.delete(hash);
    }
  }
}

export function checkLoginRateLimit(ipKey: string): boolean {
  const now = Date.now();
  const recent = (loginAttempts.get(ipKey) || []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
  if (recent.length >= RATE_LIMIT_MAX_ATTEMPTS) {
    loginAttempts.set(ipKey, recent);
    return false;
  }
  recent.push(now);
  loginAttempts.set(ipKey, recent);
  return true;
}

export function clearLoginRateLimit(ipKey: string): void {
  loginAttempts.delete(ipKey);
}

export function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const match = authHeader.match(/^Bearer\s+([a-f0-9]{64})$/i);
  return match ? match[1] : null;
}
