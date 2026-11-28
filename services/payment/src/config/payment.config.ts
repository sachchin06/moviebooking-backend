import { ConfigService } from '@nestjs/config';
import { PaymentProvider } from '@moviebooking/database';

export interface PaymentConfig {
  provider: PaymentProvider;
  /** Secret the provider signs webhooks with (Stripe calls it the endpoint secret, whsec_...). */
  webhookSecret: string;
  /** How old a webhook signature may be before it is refused, in seconds. */
  webhookToleranceSeconds: number;
  /** Where the provider sends the guest after paying, and after giving up. */
  successUrl: string;
  cancelUrl: string;
  /** This service's own address, used for the mock checkout page link. */
  publicUrl: string;
}

/**
 * Reads and checks the payment settings once, at start-up. Missing or unsupported
 * values stop the service instead of failing on the first payment.
 */
export function readPaymentConfig(config: ConfigService): PaymentConfig {
  const provider = (
    config.get<string>('PAYMENT_PROVIDER') || PaymentProvider.MOCK
  ).toUpperCase();

  if (provider !== PaymentProvider.MOCK) {
    throw new Error(
      `PAYMENT_PROVIDER "${provider}" is not supported yet; only "mock" is available`,
    );
  }
  if (config.get<string>('NODE_ENV') === 'production') {
    throw new Error('The mock payment provider cannot run in production');
  }

  const webhookSecret = config.get<string>('PAYMENT_WEBHOOK_SECRET') ?? '';
  if (webhookSecret.length < 16) {
    throw new Error(
      'PAYMENT_WEBHOOK_SECRET must be set (at least 16 characters)',
    );
  }

  const tolerance = Number(
    config.get<string>('PAYMENT_WEBHOOK_TOLERANCE_SECONDS') ?? '300',
  );
  if (!Number.isInteger(tolerance) || tolerance <= 0) {
    throw new Error(
      'PAYMENT_WEBHOOK_TOLERANCE_SECONDS must be a positive whole number',
    );
  }

  return {
    provider: PaymentProvider.MOCK,
    webhookSecret,
    webhookToleranceSeconds: tolerance,
    successUrl: config.get<string>(
      'PAYMENT_SUCCESS_URL',
      'http://localhost:3000/bookings/{BOOKING_REF}?payment=success',
    ),
    cancelUrl: config.get<string>(
      'PAYMENT_CANCEL_URL',
      'http://localhost:3000/bookings/{BOOKING_REF}?payment=cancelled',
    ),
    publicUrl: config
      .get<string>('PAYMENT_SERVICE_URL', 'http://localhost:3006')
      .replace(/\/+$/, ''),
  };
}

export const PAYMENT_CONFIG = Symbol('PAYMENT_CONFIG');
