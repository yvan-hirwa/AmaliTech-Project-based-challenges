import request from 'supertest';
import { createApp } from '../src/app';
import { InMemoryIdempotencyStore } from '../src/store/idempotencyStore';

describe('FinSafe Idempotency Gateway - Pay-Once Protocol', () => {
  let store: InMemoryIdempotencyStore;
  let app: any;

  beforeEach(() => {
    // Fast simulated delay for tests
    process.env.TEST_FAST = 'true';
    store = new InMemoryIdempotencyStore();
    app = createApp({ store });
  });

  afterEach(() => {
    store.destroy();
  });

  describe('User Story 1: The First Transaction (Happy Path)', () => {
    it('should process payment and return 201 Created with status message', async () => {
      const response = await request(app)
        .post('/process-payment')
        .set('Idempotency-Key', 'test-happy-1')
        .send({ amount: 100, currency: 'GHS' });

      expect(response.status).toBe(201);
      expect(response.body).toHaveProperty('success', true);
      expect(response.body.status).toBe('Charged 100 GHS');
      expect(response.body.amount).toBe(100);
      expect(response.body.currency).toBe('GHS');
      expect(response.body).toHaveProperty('transactionId');
      expect(response.body).toHaveProperty('processedAt');
      expect(response.headers['x-cache-hit']).toBe('false');
    });

    it('should reject request when Idempotency-Key header is missing', async () => {
      const response = await request(app)
        .post('/process-payment')
        .send({ amount: 100, currency: 'GHS' });

      expect(response.status).toBe(400);
      expect(response.body.error).toContain('Missing Idempotency-Key');
    });

    it('should reject invalid amount or currency', async () => {
      const invalidAmount = await request(app)
        .post('/process-payment')
        .set('Idempotency-Key', 'test-val-1')
        .send({ amount: -50, currency: 'GHS' });
      expect(invalidAmount.status).toBe(400);

      const invalidCurrency = await request(app)
        .post('/process-payment')
        .set('Idempotency-Key', 'test-val-2')
        .send({ amount: 100, currency: 'INVALID' });
      expect(invalidCurrency.status).toBe(400);
    });
  });

  describe('User Story 2: The Duplicate Attempt (Idempotency Logic)', () => {
    it('should replay saved response with X-Cache-Hit: true without re-processing', async () => {
      const key = 'test-dup-1';
      const payload = { amount: 250, currency: 'USD' };

      // First request
      const res1 = await request(app)
        .post('/process-payment')
        .set('Idempotency-Key', key)
        .send(payload);

      expect(res1.status).toBe(201);
      expect(res1.headers['x-cache-hit']).toBe('false');
      const originalTxId = res1.body.transactionId;

      // Duplicate request (retry)
      const res2 = await request(app)
        .post('/process-payment')
        .set('Idempotency-Key', key)
        .send(payload);

      expect(res2.status).toBe(201);
      expect(res2.headers['x-cache-hit']).toBe('true');
      expect(res2.body.transactionId).toBe(originalTxId);
      expect(res2.body.status).toBe(res1.body.status);
      expect(res2.body.processedAt).toBe(res1.body.processedAt);
    });
  });

  describe('User Story 3: Different Request, Same Key (Fraud / Error Check)', () => {
    it('should return 422 Unprocessable Entity when same key is used for different body', async () => {
      const key = 'test-mismatch-key';

      // First request with amount 100
      const res1 = await request(app)
        .post('/process-payment')
        .set('Idempotency-Key', key)
        .send({ amount: 100, currency: 'GHS' });
      expect(res1.status).toBe(201);

      // Second request with same key but amount changed to 500
      const res2 = await request(app)
        .post('/process-payment')
        .set('Idempotency-Key', key)
        .send({ amount: 500, currency: 'GHS' });

      expect(res2.status).toBe(422);
      expect(res2.body.error).toBe('Idempotency key already used for a different request body.');
    });
  });

  describe('Bonus User Story: The In-Flight Concurrency Check', () => {
    it('should handle simultaneous concurrent requests with same key without duplicate execution', async () => {
      const key = 'test-concurrent-race';
      const payload = { amount: 300, currency: 'EUR' };

      // Fire both requests concurrently at the same time
      const [resA, resB] = await Promise.all([
        request(app).post('/process-payment').set('Idempotency-Key', key).send(payload),
        request(app).post('/process-payment').set('Idempotency-Key', key).send(payload)
      ]);

      // Both must succeed with 201 Created
      expect(resA.status).toBe(201);
      expect(resB.status).toBe(201);

      // Neither should fail with 409 Conflict
      expect(resA.status).not.toBe(409);
      expect(resB.status).not.toBe(409);

      // Both should have the exact same transaction ID
      expect(resA.body.transactionId).toBe(resB.body.transactionId);
      expect(resA.body.status).toBe('Charged 300 EUR');
      expect(resB.body.status).toBe('Charged 300 EUR');

      // One of them was fresh (X-Cache-Hit: false) and one waited (X-Cache-Hit: true)
      const cacheHits = [resA.headers['x-cache-hit'], resB.headers['x-cache-hit']];
      expect(cacheHits).toContain('false');
      expect(cacheHits).toContain('true');
    });
  });

  describe("Developer's Choice: TTL Expiration and Auto-Pruning", () => {
    it('should expire idempotency key after TTL window and allow fresh processing', async () => {
      const shortTtlMs = 150; // 150ms TTL for testing
      const shortTtlStore = new InMemoryIdempotencyStore(shortTtlMs, 50);
      const shortTtlApp = createApp({ store: shortTtlStore, ttlMs: shortTtlMs });

      const key = 'ttl-test-key';
      const payload = { amount: 50, currency: 'USD' };

      // Request 1: Fresh execution
      const res1 = await request(shortTtlApp)
        .post('/process-payment')
        .set('Idempotency-Key', key)
        .send(payload);

      expect(res1.status).toBe(201);
      expect(res1.headers['x-cache-hit']).toBe('false');
      const firstTxId = res1.body.transactionId;

      // Duplicate within TTL -> Cache hit
      const res2 = await request(shortTtlApp)
        .post('/process-payment')
        .set('Idempotency-Key', key)
        .send(payload);

      expect(res2.status).toBe(201);
      expect(res2.headers['x-cache-hit']).toBe('true');
      expect(res2.body.transactionId).toBe(firstTxId);

      // Wait for TTL to expire (>150ms)
      await new Promise((r) => setTimeout(r, 200));

      // Request 3 after expiration: Should be treated as new transaction!
      const res3 = await request(shortTtlApp)
        .post('/process-payment')
        .set('Idempotency-Key', key)
        .send(payload);

      expect(res3.status).toBe(201);
      expect(res3.headers['x-cache-hit']).toBe('false');
      expect(res3.body.transactionId).not.toBe(firstTxId); // New transaction!

      shortTtlStore.destroy();
    });
  });

  describe('Health Endpoint', () => {
    it('should return 200 OK for /health', async () => {
      const res = await request(app).get('/health');
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ok');
    });
  });
});
