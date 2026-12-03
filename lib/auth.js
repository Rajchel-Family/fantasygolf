import { randomBytes, randomInt, scrypt, timingSafeEqual, createHash } from 'node:crypto';
import { promisify } from 'node:util';

const derive = promisify(scrypt);
export const SESSION_DAYS = 60;

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await derive(password, salt, 64);
  return `${salt.toString('hex')}:${hash.toString('hex')}`;
}

export async function checkPassword(password, stored) {
  const [salt, hash] = stored.split(':').map((h) => Buffer.from(h, 'hex'));
  return timingSafeEqual(await derive(password, salt, 64), hash);
}

const digest = (token) => createHash('sha256').update(token).digest('hex');

export function safeEqual(a, b) {
  return timingSafeEqual(Buffer.from(digest(String(a))), Buffer.from(digest(String(b))));
}

// Letters and digits that are hard to confuse when read aloud.
export function randomCode(length) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return Array.from({ length }, () => alphabet[randomInt(alphabet.length)]).join('');
}

export function createSession(db, userId, now) {
  const token = randomBytes(32).toString('base64url');
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now);
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
    .run(digest(token), userId, now + SESSION_DAYS * 86_400_000);
  return token;
}

export function sessionUser(db, token, now) {
  if (!token) return null;
  return db.prepare(`SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`).get(digest(token), now) ?? null;
}

export function endSession(db, token) {
  if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(digest(token));
}

// Slows down password and code guessing.
export function rateLimiter(max = 10, windowMs = 15 * 60_000) {
  const hits = new Map();
  return {
    allow(key, now) {
      const recent = (hits.get(key) ?? []).filter((t) => now - t < windowMs);
      if (recent.length >= max) return false;
      recent.push(now);
      hits.set(key, recent);
      return true;
    },
    clear: (key) => hits.delete(key),
  };
}
