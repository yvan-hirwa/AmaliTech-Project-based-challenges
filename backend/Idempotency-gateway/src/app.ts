import express, { Express, Request, Response, NextFunction } from 'express';
import { createIdempotencyMiddleware } from './middleware/idempotencyMiddleware';
import { paymentRouter } from './routes/paymentRoutes';
import { IdempotencyStore } from './store/idempotencyStore';

export interface AppOptions {
  store?: IdempotencyStore;
  ttlMs?: number;
}

export function createApp(options: AppOptions = {}): Express {
  const app = express();

  // Parse incoming JSON payloads
  app.use(express.json());

  // Health check endpoint (exempt from idempotency)
  app.get('/health', (_req: Request, res: Response) => {
    res.status(200).json({ status: 'ok', timestamp: new Date().toISOString() });
  });

  // Apply idempotency middleware to mutating routes
  app.use(createIdempotencyMiddleware(options));

  // Mount payment processing routes
  app.use('/', paymentRouter);

  // Fallback 404 handler
  app.use((_req: Request, res: Response) => {
    res.status(404).json({ error: 'Endpoint not found.' });
  });

  // Global Error Handler
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof SyntaxError && 'status' in err && (err as any).status === 400) {
      res.status(400).json({ error: 'Malformed JSON payload.' });
      return;
    }
    console.error('Unhandled server error:', err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  return app;
}
