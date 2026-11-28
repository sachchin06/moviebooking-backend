import { ConfigService } from '@nestjs/config';
import { PaymentProvider } from '@moviebooking/database';
import { readPaymentConfig } from './payment.config';

function configWith(values: Record<string, string | undefined>) {
  return {
    get: (key: string, defaultValue?: string) => values[key] ?? defaultValue,
  } as unknown as ConfigService;
}

const SECRET = 'whsec_0123456789abcdef';

describe('readPaymentConfig', () => {
  it('defaults to the mock provider with a 5-minute signature tolerance', () => {
    const config = readPaymentConfig(
      configWith({ PAYMENT_WEBHOOK_SECRET: SECRET }),
    );
    expect(config).toEqual({
      provider: PaymentProvider.MOCK,
      webhookSecret: SECRET,
      webhookToleranceSeconds: 300,
      successUrl:
        'http://localhost:3000/bookings/{BOOKING_REF}?payment=success',
      cancelUrl:
        'http://localhost:3000/bookings/{BOOKING_REF}?payment=cancelled',
      publicUrl: 'http://localhost:3006',
    });
  });

  it('reads every setting, case-insensitively for the provider, without a trailing slash on the URL', () => {
    const config = readPaymentConfig(
      configWith({
        PAYMENT_PROVIDER: 'mock',
        PAYMENT_WEBHOOK_SECRET: SECRET,
        PAYMENT_WEBHOOK_TOLERANCE_SECONDS: '60',
        PAYMENT_SUCCESS_URL: 'https://web.example/ok',
        PAYMENT_CANCEL_URL: 'https://web.example/cancel',
        PAYMENT_SERVICE_URL: 'https://pay.example/',
      }),
    );
    expect(config).toMatchObject({
      webhookToleranceSeconds: 60,
      successUrl: 'https://web.example/ok',
      cancelUrl: 'https://web.example/cancel',
      publicUrl: 'https://pay.example',
    });
  });

  it('refuses a provider that does not exist yet', () => {
    expect(() =>
      readPaymentConfig(
        configWith({
          PAYMENT_PROVIDER: 'stripe',
          PAYMENT_WEBHOOK_SECRET: SECRET,
        }),
      ),
    ).toThrow('PAYMENT_PROVIDER "STRIPE" is not supported yet');
  });

  it('refuses the mock provider in production', () => {
    expect(() =>
      readPaymentConfig(
        configWith({ NODE_ENV: 'production', PAYMENT_WEBHOOK_SECRET: SECRET }),
      ),
    ).toThrow('cannot run in production');
  });

  it.each([undefined, '', 'short'])(
    'refuses a missing or short webhook secret (%p)',
    (secret) => {
      expect(() =>
        readPaymentConfig(configWith({ PAYMENT_WEBHOOK_SECRET: secret })),
      ).toThrow('PAYMENT_WEBHOOK_SECRET must be set');
    },
  );

  it.each(['0', '-5', '1.5', 'soon'])(
    'refuses a tolerance of %p',
    (tolerance) => {
      expect(() =>
        readPaymentConfig(
          configWith({
            PAYMENT_WEBHOOK_SECRET: SECRET,
            PAYMENT_WEBHOOK_TOLERANCE_SECONDS: tolerance,
          }),
        ),
      ).toThrow('PAYMENT_WEBHOOK_TOLERANCE_SECONDS');
    },
  );
});
