import { Request, Response, NextFunction } from 'express';
import { IdempotencyStore, defaultStore } from '../store/idempotencyStore';
import { computePayloadHash } from '../utils/hasher';
import { StoredResponse } from '../types/idempotency';

export interface IdempotencyOptions {
  store?: IdempotencyStore;
  ttlMs?: number;
}

export function createIdempotencyMiddleware(options: IdempotencyOptions = {}) {
  const store = options.store || defaultStore;
  const ttlMs = options.ttlMs;

  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    // Only apply idempotency to mutating methods (POST, PUT, PATCH, DELETE)
    if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
      return next();
    }

    const idempotencyKey = (req.header('idempotency-key') || req.header('Idempotency-Key'))?.trim();

    if (!idempotencyKey) {
      res.status(400).json({
        error: 'Missing Idempotency-Key header.'
      });
      return;
    }

    const currentHash = computePayloadHash(req.body);

    try {
      const { acquired, record } = await store.acquireLock(idempotencyKey, currentHash, ttlMs);

      if (!acquired && record) {
        // Verify payload integrity against existing key
        if (record.requestHash !== currentHash) {
          res.status(422).json({
            error: 'Idempotency key already used for a different request body.'
          });
          return;
        }

        // Replay cached response for completed duplicate requests
        if (record.status === 'COMPLETED' && record.response) {
          res.setHeader('X-Cache-Hit', 'true');
          res.setHeader('X-Idempotency-Key-Expires-At', new Date(record.expiresAt).toISOString());
          res.status(record.response.statusCode).json(record.response.body);
          return;
        }

        // Await in-flight execution for concurrent requests
        if (record.status === 'IN_FLIGHT') {
          try {
            const completedResponse = await store.waitForCompletion(idempotencyKey);
            res.setHeader('X-Cache-Hit', 'true');
            res.setHeader('X-Idempotency-Key-Expires-At', new Date(record.expiresAt).toISOString());
            res.status(completedResponse.statusCode).json(completedResponse.body);
            return;
          } catch (err: any) {
            res.status(504).json({
              error: 'Gateway timeout waiting for concurrent request to finish.'
            });
            return;
          }
        }
      }

      // Initial execution: capture response stream
      res.setHeader('X-Cache-Hit', 'false');

      const originalJson = res.json.bind(res);
      const originalSend = res.send.bind(res);

      let responseCaptured = false;

      const captureAndStore = (body: any, statusCode: number) => {
        if (responseCaptured) return;
        responseCaptured = true;

        const storedResponse: StoredResponse = {
          statusCode: statusCode || res.statusCode || 200,
          headers: {
            'content-type': res.getHeader('content-type') as string
          },
          body: body
        };

        store.complete(idempotencyKey, storedResponse).catch((err) => {
          console.error(`Failed to complete idempotency record for key ${idempotencyKey}:`, err);
        });
      };

      res.json = function (body: any): Response {
        captureAndStore(body, res.statusCode);
        return originalJson(body);
      };

      res.send = function (body: any): Response {
        let parsedBody = body;
        if (typeof body === 'string') {
          try {
            parsedBody = JSON.parse(body);
          } catch {
            parsedBody = body;
          }
        }
        captureAndStore(parsedBody, res.statusCode);
        return originalSend(body);
      };

      next();
    } catch (error) {
      console.error('Idempotency middleware error:', error);
      res.status(500).json({ error: 'Internal idempotency layer error.' });
    }
  };
}
