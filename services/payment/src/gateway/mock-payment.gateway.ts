import { IncomingHttpHeaders } from 'http';
import { Inject, Injectable } from '@nestjs/common';
import { generateId } from '@moviebooking/common';
import { PaymentProvider } from '@moviebooking/database';
import { PAYMENT_CONFIG, PaymentConfig } from '../config/payment.config';
import {
  CheckoutSession,
  CheckoutSessionRequest,
  PaymentGateway,
  ProviderEvent,
} from './payment-gateway';
import { parseStripeEvent } from './stripe-event';
import {
  SIGNATURE_HEADER,
  signPayload,
  verifySignature,
} from './stripe-signature';

/**
 * Stand-in for Stripe Checkout. Sessions are not stored anywhere: the session ID and
 * the link to the mock checkout page are all it returns. Webhooks use Stripe's exact
 * signature scheme and event shape, so the webhook path is the one Stripe will use.
 */
@Injectable()
export class MockPaymentGateway implements PaymentGateway {
  readonly provider = PaymentProvider.MOCK;

  constructor(@Inject(PAYMENT_CONFIG) private readonly config: PaymentConfig) {}

  async createCheckoutSession(
    request: CheckoutSessionRequest,
  ): Promise<CheckoutSession> {
    const sessionId = `cs_mock_${generateId(24)}`;
    return {
      sessionId,
      url: `${this.config.publicUrl}/api/payments/mock-checkout/${sessionId}`,
      expiresAt: request.expiresAt,
    };
  }

  parseWebhook(rawBody: Buffer, headers: IncomingHttpHeaders): ProviderEvent {
    const header = headers[SIGNATURE_HEADER];
    verifySignature(
      rawBody,
      Array.isArray(header) ? header[0] : header,
      this.config.webhookSecret,
      this.config.webhookToleranceSeconds,
    );
    return parseStripeEvent(rawBody.toString('utf8'));
  }
}

export interface MockSessionDetails {
  sessionId: string;
  bookingRef: string;
  amountCents: number;
  currency: string;
}

/**
 * A signed, Stripe-shaped checkout session event, as Stripe would send it.
 * Used by the mock checkout page and by tests.
 */
export function createMockEvent(
  type: string,
  session: MockSessionDetails,
  paymentStatus: 'paid' | 'unpaid',
  secret: string,
): { payload: string; signature: string } {
  const payload = JSON.stringify({
    id: `evt_mock_${generateId(24)}`,
    object: 'event',
    type,
    created: Math.floor(Date.now() / 1000),
    data: {
      object: {
        id: session.sessionId,
        object: 'checkout.session',
        client_reference_id: session.bookingRef,
        metadata: { bookingRef: session.bookingRef },
        amount_total: session.amountCents,
        currency: session.currency.toLowerCase(),
        payment_status: paymentStatus,
      },
    },
  });
  return { payload, signature: signPayload(payload, secret) };
}
