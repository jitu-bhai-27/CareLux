import express from 'express';
import helmet from 'helmet';
import { q } from './db/pool';
import { errorHandler, wrap } from './http';
import { attachmentsRouter } from './routes/attachments';
import { authRouter } from './routes/auth';
import { bookingsRouter } from './routes/bookings';
import { catalogRouter } from './routes/catalog';
import { blocksRouter, chatRouter, messagesRouter, reportsRouter } from './routes/chat';
import { doctorsRouter } from './routes/doctors';
import { favoritesRouter } from './routes/favorites';
import { meRouter } from './routes/me';
import { notificationsRouter } from './routes/notifications';
import { reviewsRouter } from './routes/reviews';
import { visitsRouter } from './routes/visits';

export function buildApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(helmet());
  app.use(express.json({ limit: '100kb' }));

  app.get('/health', wrap(async (_req, res) => {
    await q('SELECT 1');
    res.json({ ok: true });
  }));

  app.use('/auth', authRouter);
  app.use('/me', meRouter);
  app.use('/catalog', catalogRouter);
  app.use('/doctors', doctorsRouter);
  app.use('/favorites', favoritesRouter);
  app.use('/bookings', bookingsRouter);
  app.use('/visits', visitsRouter);
  app.use('/visits', reviewsRouter);
  app.use('/notifications', notificationsRouter);
  app.use('/attachments', attachmentsRouter);
  app.use('/conversations', chatRouter);
  app.use('/messages', messagesRouter);
  app.use('/blocks', blocksRouter);
  app.use('/reports', reportsRouter);

  app.use((_req, res) => res.status(404).json({ error: { code: 'not_found', message: 'Not found' } }));
  app.use(errorHandler);
  return app;
}

// Vercel Express entrypoint. Local development continues using main.ts.
const app = buildApp();
export default app;
