import { createHmac, timingSafeEqual } from 'node:crypto';
import { config } from '../config.js';

/**
 * Sticker payload format (PRD §8.1):  OP1.<base64url(serial)>.<first 16 hex chars of HMAC-SHA256(serial)>
 * The sticker carries no reward values; cash and points are only ever looked up server-side.
 */
const VERSION = 'OP1';

function sign(serial: string): string {
  return createHmac('sha256', config.qrHmacSecret).update(serial).digest('hex').slice(0, 16);
}

export function makeToken(serial: string): string {
  return `${VERSION}.${Buffer.from(serial, 'utf8').toString('base64url')}.${sign(serial)}`;
}

export function looksLikeToken(input: string): boolean {
  return input.startsWith(`${VERSION}.`);
}

/** Returns the serial if the signature is genuine, otherwise null (forged or corrupted sticker). */
export function verifyToken(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== VERSION) return null;
  let serial: string;
  try {
    serial = Buffer.from(parts[1], 'base64url').toString('utf8');
  } catch {
    return null;
  }
  const expected = Buffer.from(sign(serial));
  const given = Buffer.from(parts[2]);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return serial;
}
