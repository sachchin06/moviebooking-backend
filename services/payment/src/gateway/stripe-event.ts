import { AppException } from '@moviebooking/common';
import { ProviderEvent } from './payment-gateway';

/** The checkout session events the payment service acts on. Others are recorded and ignored. */
export const EVENT_TYPES = {
  SESSION_COMPLETED: 'checkout.session.completed',
  ASYNC_PAYMENT_SUCCEEDED: 'checkout.session.async_payment_succeeded',
  ASYNC_PAYMENT_FAILED: 'checkout.session.async_payment_failed',
  SESSION_EXPIRED: 'checkout.session.expired',
} as const;

/**
 * Reads a Stripe-shaped event:
 *   { id, type, data: { object: { object: "checkout.session", id, payment_status } } }
 * The mock sends the same shape, so this stays when the Stripe gateway is added.
 */
export function parseStripeEvent(payload: string): ProviderEvent {
  let body: unknown;
  try {
    body = JSON.parse(payload);
  } catch {
    throw invalid();
  }

  const event = body as {
    id?: unknown;
    type?: unknown;
    data?: { object?: Record<string, unknown> };
  };
  if (
    typeof event?.id !== 'string' ||
    event.id.length === 0 ||
    event.id.length > 255 ||
    typeof event.type !== 'string' ||
    event.type.length === 0 ||
    event.type.length > 100
  ) {
    throw invalid();
  }

  const object = event.data?.object;
  const isSession =
    object?.object === 'checkout.session' && typeof object.id === 'string';

  return {
    id: event.id,
    type: event.type,
    sessionId: isSession ? (object.id as string) : null,
    paymentStatus:
      isSession && typeof object.payment_status === 'string'
        ? object.payment_status
        : null,
    payload,
  };
}

function invalid(): AppException {
  return new AppException(
    'VALIDATION_ERROR',
    'Webhook body is not a valid event',
  );
}
