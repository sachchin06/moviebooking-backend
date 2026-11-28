import { PaymentProvider } from '@moviebooking/database';
import { createMockEvent, MockPaymentGateway } from './mock-payment.gateway';
import { signPayload } from './stripe-signature';
import { TEST_CONFIG, WEBHOOK_SECRET } from '../testing/test-helpers';

const SESSION = {
  sessionId: 'cs_mock_1',
  bookingRef: 'REF0000001',
  amountCents: 2500,
  currency: 'GBP',
};

describe('MockPaymentGateway', () => {
  const gateway = new MockPaymentGateway(TEST_CONFIG);

  it('opens a session with a random ID, a link to the mock checkout page and the booking deadline', async () => {
    const expiresAt = new Date('2030-01-01T10:10:00Z');
    const request = {
      bookingRef: 'REF0000001',
      email: 'guest@example.com',
      amountCents: 2500,
      currency: 'GBP',
      expiresAt,
    };
    const a = await gateway.createCheckoutSession(request);
    const b = await gateway.createCheckoutSession(request);

    expect(gateway.provider).toBe(PaymentProvider.MOCK);
    expect(a.sessionId).toMatch(/^cs_mock_[1-9A-Z]{24}$/);
    expect(a.sessionId).not.toBe(b.sessionId);
    expect(a.url).toBe(
      `http://payments.test/api/payments/mock-checkout/${a.sessionId}`,
    );
    expect(a.expiresAt).toBe(expiresAt);
  });

  it('accepts a webhook signed with the webhook secret', () => {
    const { payload, signature } = createMockEvent(
      'checkout.session.completed',
      SESSION,
      'paid',
      WEBHOOK_SECRET,
    );
    const event = gateway.parseWebhook(Buffer.from(payload), {
      'stripe-signature': signature,
    });
    expect(event).toMatchObject({
      type: 'checkout.session.completed',
      sessionId: 'cs_mock_1',
      paymentStatus: 'paid',
      payload,
    });
    expect(event.id).toMatch(/^evt_mock_/);
  });

  it('uses the first header value when the header is repeated', () => {
    const { payload, signature } = createMockEvent(
      'checkout.session.expired',
      SESSION,
      'unpaid',
      WEBHOOK_SECRET,
    );
    expect(() =>
      gateway.parseWebhook(Buffer.from(payload), {
        'stripe-signature': [signature, 't=1,v1=00'],
      } as never),
    ).not.toThrow();
  });

  it('refuses a webhook signed with another secret, or unsigned', () => {
    const { payload } = createMockEvent(
      'checkout.session.completed',
      SESSION,
      'paid',
      WEBHOOK_SECRET,
    );
    expect(() =>
      gateway.parseWebhook(Buffer.from(payload), {
        'stripe-signature': signPayload(payload, 'whsec_somebody_else'),
      }),
    ).toThrow('Webhook signature does not match');
    expect(() => gateway.parseWebhook(Buffer.from(payload), {})).toThrow(
      'Webhook signature missing',
    );
  });

  it('builds Stripe-shaped events: session object, reference, amount and lower-case currency', () => {
    const { payload } = createMockEvent(
      'checkout.session.completed',
      SESSION,
      'paid',
      WEBHOOK_SECRET,
    );
    expect(JSON.parse(payload)).toMatchObject({
      object: 'event',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_mock_1',
          object: 'checkout.session',
          client_reference_id: 'REF0000001',
          amount_total: 2500,
          currency: 'gbp',
          payment_status: 'paid',
        },
      },
    });
  });
});
