import crypto from 'crypto';

/**
 * Deterministically sorts object keys and serializes to JSON string.
 */
export function canonicalizeJson(obj: any): string {
  if (obj === null || typeof obj !== 'object') {
    return JSON.stringify(obj) ?? '';
  }

  if (Array.isArray(obj)) {
    return '[' + obj.map((item) => canonicalizeJson(item)).join(',') + ']';
  }

  const sortedKeys = Object.keys(obj).sort();
  const entries = sortedKeys.map((key) => `${JSON.stringify(key)}:${canonicalizeJson(obj[key])}`);
  return '{' + entries.join(',') + '}';
}

/**
 * Computes a SHA-256 cryptographic hash of a given payload.
 */
export function computePayloadHash(payload: any): string {
  const canonicalString = canonicalizeJson(payload);
  return crypto.createHash('sha256').update(canonicalString).digest('hex');
}
