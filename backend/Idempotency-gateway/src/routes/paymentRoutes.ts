import { Router, Request, Response } from 'express';
import crypto from 'crypto';
import { PaymentRequest, PaymentResponse } from '../types/idempotency';

export const paymentRouter = Router();

/**
 * Helper to simulate a delay (default 2 seconds as specified in challenge).
 */
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

paymentRouter.post('/process-payment', async (req: Request, res: Response): Promise<void> => {
  const { amount, currency, description } = req.body as PaymentRequest;

  // Validate request payload
  if (amount === undefined || typeof amount !== 'number' || amount <= 0) {
    res.status(400).json({
      error: 'Invalid payment amount. Amount must be a positive number.'
    });
    return;
  }

  if (!currency || typeof currency !== 'string' || currency.trim().length !== 3) {
    res.status(400).json({
      error: 'Invalid currency code. Must be a 3-letter ISO code (e.g., GHS, USD).'
    });
    return;
  }

  const normalizedCurrency = currency.toUpperCase().trim();

  // Simulate payment processing time (e.g., contacting banking network)
  // Can be adjusted via SIMULATED_DELAY_MS env var (default: 2000ms)
  const processingDelay = process.env.NODE_ENV === 'test' && process.env.TEST_FAST === 'true'
    ? 50
    : parseInt(process.env.SIMULATED_DELAY_MS || '2000', 10);

  await delay(processingDelay);

  const transactionId = `txn_${crypto.randomBytes(8).toString('hex')}`;

  const responsePayload: PaymentResponse = {
    success: true,
    status: `Charged ${amount} ${normalizedCurrency}`,
    transactionId,
    amount,
    currency: normalizedCurrency,
    processedAt: new Date().toISOString()
  };

  res.status(201).json(responsePayload);
});
