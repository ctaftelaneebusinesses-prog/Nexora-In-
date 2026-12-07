import { createServer } from 'node:http';
import { createApp } from './app';
import { env } from './env';
import { initRealtime } from './lib/realtime';
import { db } from './db';
import { closeBrowser } from './pdf/render';

const server = createServer(createApp());
initRealtime(server);
server.listen(env.port, () => console.log(`${env.appName} API listening on :${env.port}`));

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    server.close();
    await closeBrowser().catch(() => {});
    await db.$disconnect();
    process.exit(0);
  });
}
