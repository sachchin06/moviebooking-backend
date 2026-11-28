import { createHmac, timingSafeEqual } from 'crypto';
import { AppException } from '@moviebooking/common';

/** Header Stripe puts the signature in. The mock uses the same header and scheme. */
export const SIGNATURE_HEADER = 'stripe-signature';

/**
 * Stripe's webhook signature scheme:
 *   Stripe-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">
 * Several v1 values may be present while a secret is being rotated; any match passes.
 */
export function signPayload(
  payload: string,
  secret: string,
  timestamp = Math.floor(Date.now() / 1000),
): string {
  return `t=${timestamp},v1=${hmac(secret, timestamp, payload)}`;
}

/**
 * Throws a 400 unless the header carries a valid signature for this exact body,
 * made no more than `toleranceSeconds` ago (which limits replaying a captured
 * request). The comparison runs in constant time.
 */
export function verifySignature(
  payload: Buffer,
  header: string | undefined,
  secret: string,
  toleranceSeconds: number,
  nowSeconds = Math.floor(Date.now() / 1000),
): void {
  if (!header) {
    throw invalid('Webhook signature missing');
  }

  let timestamp: number | undefined;
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const [key, value] = part.trim().split('=', 2);
    if (key === 't') timestamp = Number(value);
    if (key === 'v1' && value) signatures.push(value);
  }

  if (!timestamp || !Number.isInteger(timestamp) || signatures.length === 0) {
    throw invalid('Webhook signature malformed');
  }
  if (Math.abs(nowSeconds - timestamp) > toleranceSeconds) {
    throw invalid('Webhook signature timestamp outside the tolerance');
  }

  const expected = Buffer.from(hmac(secret, timestamp, payload), 'hex');
  const matches = signatures.some((signature) => {
    const provided = Buffer.from(signature, 'hex');
    return (
      provided.length === expected.length && timingSafeEqual(provided, expected)
    );
  });
  if (!matches) {
    throw invalid('Webhook signature does not match');
  }
}

function hmac(secret: string, timestamp: number, payload: string | Buffer) {
  return createHmac('sha256', secret)
    .update(`${timestamp}.`)
    .update(payload)
    .digest('hex');
}

function invalid(message: string): AppException {
  return new AppException('VALIDATION_ERROR', message);
}
