import './env';
import express from 'express';
import cookieParser from 'cookie-parser';
import helmet from 'helmet';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { env, ROOT_DIR } from './env';
import { errorHandler, forbidden, notFound } from './lib/http';
import { requireAuth } from './lib/auth';
import { projectAccess } from './lib/access';
import { readStored } from './lib/storage';
import { auth } from './routes/auth';
import { team } from './routes/team';
import { projects } from './routes/projects';
import { notifications } from './routes/notifications';
import { documents } from './routes/documents';
import './routes/locations';
import './routes/schedule';
import './routes/shots';
import './routes/storyboard';
import './routes/story';
import { publicCallSheets } from './routes/callsheets';

export function createApp() {
  const app = express();
  app.set('trust proxy', env.trustProxy);
  app.disable('x-powered-by');
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          'default-src': ["'self'"],
          'img-src': ["'self'", 'data:', 'blob:', 'https://*.tile.openstreetmap.org'],
          'style-src': ["'self'", "'unsafe-inline'"],
          'connect-src': ["'self'", 'ws:', 'wss:'],
          'upgrade-insecure-requests': env.secureCookies ? [] : null,
        },
      },
      // OpenStreetMap tile servers require a referrer.
      referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
      strictTransportSecurity: env.secureCookies,
    }),
  );
  app.use(express.json({ limit: '6mb' }));
  app.use(cookieParser());

  // CSRF defence on top of SameSite=Lax cookies: a cross-site page cannot set this header without a CORS preflight.
  app.use('/api', (req, _res, next) => {
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.get('x-requested-with') !== 'nexora') {
      throw forbidden('Missing request header.');
    }
    next();
  });

  app.get('/api/health', (_req, res) => void res.json({ ok: true }));
  app.use('/api/auth', auth);
  app.use('/api/team', team);
  app.use('/api/projects', projects);
  app.use('/api/notifications', notifications);
  app.use('/api/documents', documents);
  app.use('/api/cs', publicCallSheets);
  app.use('/api', () => {
    throw notFound('Unknown API route.');
  });

  app.get('/uploads/:projectId/:file', requireAuth, async (req, res) => {
    const { projectId, file } = req.params as { projectId: string; file: string };
    const found = await projectAccess(req.user!.id, projectId);
    if (!found?.access) throw notFound();
    const data = await readStored(`${projectId}/${file}`);
    if (!data) throw notFound();
    res.set('Cache-Control', 'private, max-age=86400').type('image/jpeg').send(data);
  });

  const web = path.join(ROOT_DIR, 'web', 'dist');
  if (existsSync(web)) {
    app.use(express.static(web, { index: false, maxAge: '1h' }));
    app.get(/^(?!\/(api|uploads|socket\.io)).*/, (_req, res) => res.sendFile(path.join(web, 'index.html')));
  }

  app.use(errorHandler);
  return app;
}
