import { execSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { PrismaClient } from '@prisma/client';

export default function setup() {
  const url = process.env.TEST_RUN_URL!;
  const schema = new URL(url).searchParams.get('schema')!;
  execSync('npx prisma migrate deploy', { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });
  return async () => {
    // Remove only the schema this run created.
    if (/^test_run_\d+$/.test(schema)) {
      const db = new PrismaClient({ datasources: { db: { url } } });
      await db.$executeRawUnsafe(`DROP SCHEMA "${schema}" CASCADE`);
      await db.$disconnect();
    }
    rmSync('test/.uploads', { recursive: true, force: true });
  };
}
