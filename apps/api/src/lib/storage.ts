import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import { config } from '../config.js';
import { HttpError } from './errors.js';

/**
 * Local file storage (PRD §9.2: /var/www/orion-uploads initially, R2 later). Callers only ever get
 * back an opaque relative key; the absolute path is resolved here and confined to the upload root.
 */
const root = path.resolve(config.uploadDir);

function resolveKey(key: string): string {
  const abs = path.resolve(root, key);
  if (!abs.startsWith(root + path.sep)) throw new HttpError(400, 'invalid_path', 'Invalid file reference');
  return abs;
}

export async function saveFile(folder: 'kawach' | 'kyc' | 'public/life-store', ext: string, data: Buffer): Promise<string> {
  const key = `${folder}/${randomUUID()}${ext}`;
  const abs = resolveKey(key);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, data, { mode: 0o640 });
  return key;
}

export async function readStored(key: string): Promise<Buffer> {
  try {
    return await readFile(resolveKey(key));
  } catch {
    throw new HttpError(404, 'file_missing', 'The stored file could not be found');
  }
}

export async function removeStored(key: string | null | undefined): Promise<void> {
  if (key) await unlink(resolveKey(key)).catch(() => undefined);
}

/** In-memory multipart parsing with a hard size cap; content is checked by magic bytes, not by the client's MIME type. */
export const singleUpload = (field: string, maxBytes: number) =>
  multer({ storage: multer.memoryStorage(), limits: { fileSize: maxBytes, files: 1, fields: 20 } }).single(field);

export const isPdf = (b: Buffer) => b.subarray(0, 5).toString('latin1') === '%PDF-';

export function imageExt(b: Buffer): '.jpg' | '.png' | '.webp' | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return '.jpg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return '.png';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP') return '.webp';
  return null;
}

export const IMAGE_TYPES: Record<string, string> = { '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

/** Public image keys look like `public/life-store/<uuid>.<ext>`; only that exact shape is served. */
export const PUBLIC_IMAGE_RE = /^[0-9a-f-]{36}\.(jpg|png|webp)$/;
