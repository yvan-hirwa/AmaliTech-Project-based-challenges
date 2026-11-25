import { EventEmitter } from 'events';
import { IdempotencyRecord, StoredResponse } from '../types/idempotency';

export interface IdempotencyStore {
  get(key: string): Promise<IdempotencyRecord | null>;
  acquireLock(key: string, requestHash: string, ttlMs?: number): Promise<{ acquired: boolean; record?: IdempotencyRecord }>;
  complete(key: string, response: StoredResponse): Promise<void>;
  waitForCompletion(key: string, timeoutMs?: number): Promise<StoredResponse>;
  clear(): void;
  destroy(): void;
}

export class InMemoryIdempotencyStore implements IdempotencyStore {
  private records: Map<string, IdempotencyRecord> = new Map();
  private emitter: EventEmitter = new EventEmitter();
  private defaultTtlMs: number;
  private cleanupInterval: NodeJS.Timeout | null = null;

  /**
   * @param defaultTtlMs Default Time-To-Live in milliseconds (defaults to 24 hours)
   * @param cleanupIntervalMs Interval to purge expired keys (defaults to 60 seconds)
   */
  constructor(defaultTtlMs: number = 24 * 60 * 60 * 1000, cleanupIntervalMs: number = 60 * 1000) {
    this.defaultTtlMs = defaultTtlMs;
    this.emitter.setMaxListeners(100);

    // Background timer to prune expired entries
    if (cleanupIntervalMs > 0) {
      this.cleanupInterval = setInterval(() => this.purgeExpired(), cleanupIntervalMs);
      if (this.cleanupInterval.unref) {
        this.cleanupInterval.unref(); // Do not block Node event loop from exiting
      }
    }
  }

  /**
   * Retrieves an active, non-expired record by key.
   */
  async get(key: string): Promise<IdempotencyRecord | null> {
    const record = this.records.get(key);
    if (!record) {
      return null;
    }

    // Check if expired
    if (Date.now() > record.expiresAt) {
      this.records.delete(key);
      return null;
    }

    return record;
  }

  /**
   * Atomically acquires an in-flight lock for the given key and request hash.
   */
  async acquireLock(
    key: string,
    requestHash: string,
    ttlMs: number = this.defaultTtlMs
  ): Promise<{ acquired: boolean; record?: IdempotencyRecord }> {
    const existing = await this.get(key);

    if (existing) {
      return { acquired: false, record: existing };
    }

    const now = Date.now();
    const newRecord: IdempotencyRecord = {
      key,
      requestHash,
      status: 'IN_FLIGHT',
      createdAt: now,
      expiresAt: now + ttlMs
    };

    this.records.set(key, newRecord);
    return { acquired: true, record: newRecord };
  }

  /**
   * Marks an in-flight record as COMPLETED and notifies all waiting subscribers.
   */
  async complete(key: string, response: StoredResponse): Promise<void> {
    const record = this.records.get(key);
    if (!record) {
      return;
    }

    record.status = 'COMPLETED';
    record.response = response;

    // Notify any concurrent requests awaiting this response
    this.emitter.emit(`completed:${key}`, response);
  }

  /**
   * Waits for an in-flight request to finish, resolving with the original response.
   */
  async waitForCompletion(key: string, timeoutMs: number = 10000): Promise<StoredResponse> {
    const current = await this.get(key);
    if (current && current.status === 'COMPLETED' && current.response) {
      return current.response;
    }

    return new Promise<StoredResponse>((resolve, reject) => {
      let timer: NodeJS.Timeout;

      const onCompleted = (response: StoredResponse) => {
        clearTimeout(timer);
        resolve(response);
      };

      timer = setTimeout(() => {
        this.emitter.removeListener(`completed:${key}`, onCompleted);
        reject(new Error(`Timed out waiting for in-flight request on key: ${key}`));
      }, timeoutMs);

      this.emitter.once(`completed:${key}`, onCompleted);
    });
  }

  /**
   * Prunes all expired keys from storage.
   */
  public purgeExpired(): number {
    const now = Date.now();
    let purgedCount = 0;

    for (const [key, record] of this.records.entries()) {
      if (now > record.expiresAt) {
        this.records.delete(key);
        purgedCount++;
      }
    }

    return purgedCount;
  }

  /**
   * Clears all records (useful in test teardown).
   */
  clear(): void {
    this.records.clear();
    this.emitter.removeAllListeners();
  }

  /**
   * Destroys timers and clean up resources.
   */
  destroy(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
    this.clear();
  }
}

// Export singleton instance for app-wide usage
export const defaultStore = new InMemoryIdempotencyStore();
