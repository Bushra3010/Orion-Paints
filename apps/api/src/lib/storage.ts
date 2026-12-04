import { randomUUID } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import multer from 'multer';
import { config } from '../config.js';
import { pool } from '../db.js';
import { HttpError } from './errors.js';

/**
 * File storage behind an opaque key such as `kawach/<uuid>.pdf`. Callers never see a path.
 * - On a Node server: a private folder on disk (UPLOAD_DIR), outside any web root (PRD §9.2).
 * - On Cloudflare Workers: an R2 bucket if one is bound, otherwise rows in PostgreSQL (useBlobStore()).
 */
export interface BlobStore {
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer | null>;
  delete(key: string): Promise<void>;
}

const KEY_RE = /^(kawach|kyc|public\/life-store|public\/schemes)\/[0-9a-f-]{36}\.(pdf|jpg|png|webp)$/;
function checkKey(key: string) {
  if (!KEY_RE.test(key)) throw new HttpError(400, 'invalid_path', 'Invalid file reference');
}

function diskStore(): BlobStore {
  const root = path.resolve(config.uploadDir);
  const abs = (key: string) => {
    const p = path.resolve(root, key);
    if (!p.startsWith(root + path.sep)) throw new HttpError(400, 'invalid_path', 'Invalid file reference');
    return p;
  };
  return {
    async put(key, data) {
      await mkdir(path.dirname(abs(key)), { recursive: true });
      await writeFile(abs(key), data, { mode: 0o640 });
    },
    async get(key) {
      try {
        return await readFile(abs(key));
      } catch {
        return null;
      }
    },
    async delete(key) {
      await unlink(abs(key)).catch(() => undefined);
    },
  };
}

/** Files as rows in PostgreSQL (migration 006): used on Cloudflare when no R2 bucket is bound. */
export function databaseStore(): BlobStore {
  return {
    async put(key, data, contentType) {
      await pool.query(
        `INSERT INTO stored_files (key, content_type, size_bytes, data) VALUES ($1, $2, $3, $4)
         ON CONFLICT (key) DO UPDATE SET content_type = EXCLUDED.content_type, size_bytes = EXCLUDED.size_bytes, data = EXCLUDED.data`,
        [key, contentType, data.length, data],
      );
    },
    async get(key) {
      const { rows } = await pool.query(`SELECT data FROM stored_files WHERE key = $1`, [key]);
      return rows[0]?.data ?? null;
    },
    async delete(key) {
      await pool.query(`DELETE FROM stored_files WHERE key = $1`, [key]);
    },
  };
}

let store: BlobStore | null = null;
const blobs = () => (store ??= process.env.FILE_STORE === 'database' ? databaseStore() : diskStore());

/** Used by the Cloudflare Worker entry to switch storage to R2. */
export function useBlobStore(s: BlobStore) {
  store = s;
}

const TYPES: Record<string, string> = { '.pdf': 'application/pdf', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

export async function saveFile(folder: 'kawach' | 'kyc' | 'public/life-store' | 'public/schemes', ext: string, data: Buffer): Promise<string> {
  const key = `${folder}/${randomUUID()}${ext}`;
  checkKey(key);
  await blobs().put(key, data, TYPES[ext] ?? 'application/octet-stream');
  return key;
}

export async function readStored(key: string): Promise<Buffer> {
  checkKey(key);
  const data = await blobs().get(key);
  if (!data) throw new HttpError(404, 'file_missing', 'The stored file could not be found');
  return data;
}

export async function removeStored(key: string | null | undefined): Promise<void> {
  if (!key || !KEY_RE.test(key)) return;
  await blobs().delete(key).catch(() => undefined);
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

/** Public image keys look like `public/life-store/<uuid>.<ext>` or `public/schemes/<uuid>.<ext>`; only that exact file-name shape is served. */
export const PUBLIC_IMAGE_RE = /^[0-9a-f-]{36}\.(jpg|png|webp)$/;
