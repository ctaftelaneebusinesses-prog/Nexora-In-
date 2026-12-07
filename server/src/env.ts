import { config } from 'dotenv';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// server/src (dev) and server/dist (build) are both one level below server/.
export const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ROOT_DIR = path.resolve(SERVER_DIR, '..');
config({ path: path.join(ROOT_DIR, '.env'), quiet: true });

const isProd = process.env.NODE_ENV === 'production';
const isTest = process.env.NODE_ENV === 'test';
const jwtSecret = process.env.JWT_SECRET || (isTest ? 'test-secret-test-secret-test-secret' : '');
if (jwtSecret.length < 32) throw new Error('JWT_SECRET must be set to at least 32 characters (see .env.example).');

export const env = {
  isProd,
  isTest,
  jwtSecret,
  port: Number(process.env.PORT || 4000),
  appName: process.env.APP_NAME || 'Nexora Filmworks',
  appUrl: (process.env.APP_URL || 'http://localhost:5173').replace(/\/$/, ''),
  trustProxy: Number(process.env.TRUST_PROXY || 0),
  secureCookies: isProd && process.env.COOKIE_INSECURE !== 'true',
  uploadDir: process.env.UPLOAD_DIR || path.join(SERVER_DIR, 'uploads'),
  smtp: {
    host: isTest ? '' : process.env.SMTP_HOST || '',
    port: Number(process.env.SMTP_PORT || 587),
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.SMTP_FROM || 'Nexora Filmworks <no-reply@localhost>',
  },
  s3: {
    bucket: isTest ? '' : process.env.S3_BUCKET || '',
    region: process.env.S3_REGION || 'auto',
    endpoint: process.env.S3_ENDPOINT || '',
    accessKeyId: process.env.S3_ACCESS_KEY_ID || '',
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY || '',
  },
};
