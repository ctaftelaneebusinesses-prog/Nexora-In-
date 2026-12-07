// Local PostgreSQL for development when no system Postgres is installed.
// Data lives in .devdb/ at the repository root. Stop with Ctrl+C.
import EmbeddedPostgres from 'embedded-postgres';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dataDir = fileURLToPath(new URL('../../.devdb', import.meta.url));
const port = Number(process.env.DEV_DB_PORT ?? 5433);

const pg = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'nexora',
  password: 'nexora',
  port,
  persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C'],
});

if (!existsSync(`${dataDir}/PG_VERSION`)) await pg.initialise();
await pg.start();
for (const db of ['nexora', 'nexora_test']) {
  await pg.createDatabase(db).catch(() => {});
}
console.log(`Dev database ready: postgresql://nexora:nexora@localhost:${port}/nexora`);

const stop = async () => {
  await pg.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
setInterval(() => {}, 1 << 30);
