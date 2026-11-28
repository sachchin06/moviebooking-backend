import { IncomingHttpHeaders } from 'http';
import { PaymentProvider } from '@moviebooking/database';

export interface CheckoutSessionRequest {
  bookingRef: string;
  email: string;
  amountCents: number;
  currency: string;
  /** The booking's payment deadline. */
  expiresAt: Date;
}

export interface CheckoutSession {
  sessionId: string;
  /** Page the guest is sent to, to pay. */
  url: string;
  /** When the provider closes the session if it is not paid. */
  expiresAt: Date;
}

/** A verified webhook event, reduced to what the payment service acts on. */
export interface ProviderEvent {
  id: string;
  type: string;
  /** The checkout session the event is about, if it is about one. */
  sessionId: string | null;
  /** The provider's payment state for the session, e.g. "paid" or "unpaid". */
  paymentStatus: string | null;
  /** The request body exactly as received, stored for audit. */
  payload: string;
}

/**
 * What the payment service needs from a payment provider. The mock implements it
 * today; a Stripe implementation replaces it without changing the services that use it.
 */
export interface PaymentGateway {
  readonly provider: PaymentProvider;

  createCheckoutSession(
    request: CheckoutSessionRequest,
  ): Promise<CheckoutSession>;

  /**
   * Checks the webhook's signature over the raw body and returns the event.
   * Throws a 400 AppException if the signature is missing, wrong or too old, or the
   * body is not a valid event.
   */
  parseWebhook(rawBody: Buffer, headers: IncomingHttpHeaders): ProviderEvent;
}

export const PAYMENT_GATEWAY = Symbol('PAYMENT_GATEWAY');
