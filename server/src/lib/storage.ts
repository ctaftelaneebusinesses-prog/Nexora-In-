import { mkdir, readFile, writeFile, unlink } from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { S3Client, PutObjectCommand, GetObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import sharp from 'sharp';
import multer from 'multer';
import { env } from '../env';
import { badRequest } from './http';

// Stored URLs are always /uploads/<projectId>/<file>, served through an authenticated route,
// so the bucket stays private and moving between disk and S3 needs no data migration.
const KEY = /^[a-z0-9]+\/[a-z0-9-]+\.jpg$/i;

const s3 = env.s3.bucket
  ? new S3Client({
      region: env.s3.region,
      ...(env.s3.endpoint ? { endpoint: env.s3.endpoint, forcePathStyle: true } : {}),
      ...(env.s3.accessKeyId
        ? { credentials: { accessKeyId: env.s3.accessKeyId, secretAccessKey: env.s3.secretAccessKey } }
        : {}),
    })
  : null;

async function put(key: string, data: Buffer) {
  if (s3) {
    await s3.send(new PutObjectCommand({ Bucket: env.s3.bucket, Key: key, Body: data, ContentType: 'image/jpeg' }));
    return;
  }
  const file = path.join(env.uploadDir, key);
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, data);
}

export async function readStored(key: string): Promise<Buffer | null> {
  if (!KEY.test(key)) return null;
  try {
    if (s3) {
      const res = await s3.send(new GetObjectCommand({ Bucket: env.s3.bucket, Key: key }));
      return Buffer.from(await res.Body!.transformToByteArray());
    }
    return await readFile(path.join(env.uploadDir, key));
  } catch {
    return null;
  }
}

export const keyFromUrl = (url: string) => url.replace(/^\/uploads\//, '');

export async function removeStored(...urls: (string | null | undefined)[]) {
  for (const url of urls) {
    if (!url) continue;
    const key = keyFromUrl(url);
    if (!KEY.test(key)) continue;
    try {
      if (s3) await s3.send(new DeleteObjectCommand({ Bucket: env.s3.bucket, Key: key }));
      else await unlink(path.join(env.uploadDir, key));
    } catch {
      /* already gone */
    }
  }
}

export async function dataUri(url: string | null | undefined): Promise<string> {
  const data = url ? await readStored(keyFromUrl(url)) : null;
  return data ? `data:image/jpeg;base64,${data.toString('base64')}` : '';
}

const MAX_FILE = 20 * 1024 * 1024;
export const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_FILE, files: 20, fields: 20 } });

const isHeic = (b: Buffer) =>
  b.length > 12 && b.toString('ascii', 4, 8) === 'ftyp' && /^(heic|heix|hevc|mif1|msf1|heim|heis)/.test(b.toString('ascii', 8, 12));

/** Validates by content (never by the client's file name or MIME type), resizes and re-encodes. */
export async function saveImage(projectId: string, input: Buffer): Promise<{ url: string; thumbUrl: string }> {
  let source = input;
  try {
    if (isHeic(input)) {
      const { default: convert } = await import('heic-convert');
      source = Buffer.from(await convert({ buffer: input as unknown as ArrayBuffer, format: 'JPEG', quality: 0.92 }));
    }
    const meta = await sharp(source).metadata();
    if (!['jpeg', 'png', 'webp'].includes(meta.format ?? '')) throw new Error('type');
    const resize = (size: number, quality: number) =>
      sharp(source)
        .rotate()
        .resize({ width: size, height: size, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality, mozjpeg: true })
        .toBuffer();
    const [full, thumb] = await Promise.all([resize(1920, 82), resize(640, 75)]);
    const id = crypto.randomUUID();
    await put(`${projectId}/${id}.jpg`, full);
    await put(`${projectId}/${id}-t.jpg`, thumb);
    return { url: `/uploads/${projectId}/${id}.jpg`, thumbUrl: `/uploads/${projectId}/${id}-t.jpg` };
  } catch {
    throw badRequest('Only JPG, PNG, WebP or HEIC images can be uploaded.');
  }
}
