export type IdempotencyStatus = 'IN_FLIGHT' | 'COMPLETED';

export interface StoredResponse {
  statusCode: number;
  headers: Record<string, string | number | undefined>;
  body: any;
}

export interface IdempotencyRecord {
  key: string;
  requestHash: string;
  status: IdempotencyStatus;
  response?: StoredResponse;
  createdAt: number;
  expiresAt: number;
}

export interface PaymentRequest {
  amount: number;
  currency: string;
  description?: string;
  [key: string]: any;
}

export interface PaymentResponse {
  success: boolean;
  status: string;
  transactionId: string;
  amount: number;
  currency: string;
  processedAt: string;
}
