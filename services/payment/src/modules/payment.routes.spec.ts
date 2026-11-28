import { INestApplication, Logger, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { AppException, HttpExceptionFilter } from '@moviebooking/common';
import { Payment, PaymentEvent, PaymentStatus } from '@moviebooking/database';
import { BookingClient } from '../clients/booking.client';
import { PAYMENT_CONFIG } from '../config/payment.config';
import { MockPaymentGateway } from '../gateway/mock-payment.gateway';
import { PAYMENT_GATEWAY } from '../gateway/payment-gateway';
import { signPayload } from '../gateway/stripe-signature';
import { fakePaymentEvents, fakePayments } from '../testing/fake-repository';
import { TEST_CONFIG, WEBHOOK_SECRET } from '../testing/test-helpers';
import { CheckoutController } from './checkout/checkout.controller';
import { CheckoutService } from './checkout/checkout.service';
import { MockCheckoutController } from './mock-checkout/mock-checkout.controller';
import { WebhooksController } from './webhooks/webhooks.controller';
import { WebhookService } from './webhooks/webhook.service';

/**
 * The payment journey over HTTP: real controllers, services and mock gateway, the
 * app created with rawBody as main.ts does, and only the tables and the booking
 * service faked. The fake booking follows the booking service's state rules.
 */
describe('payment routes (checkout → mock pay → webhook replay)', () => {
  let app: INestApplication;
  let baseUrl: string;
  let payments: ReturnType<typeof fakePayments>;
  let events: ReturnType<typeof fakePaymentEvents>;
  const booking = { status: 'HOLDING', paymentExpiresAt: '' };

  const bookingClient = {
    getBooking: jest.fn(async (bookingRef: string) =>
      bookingRef === 'REF0000001'
        ? {
            id: 7,
            bookingRef,
            showId: 3,
            email: 'guest@example.com',
            status: booking.status,
            totalAmountCents: 2500,
            currency: 'GBP',
          }
        : null,
    ),
    markPaymentPending: jest.fn(async (bookingRef: string) => {
      if (booking.status === 'HOLDING') {
        booking.status = 'PAYMENT_PENDING';
        booking.paymentExpiresAt = new Date(Date.now() + 600_000).toISOString();
      }
      return { bookingRef, ...booking };
    }),
    confirm: jest.fn(async (bookingRef: string) => {
      if (booking.status === 'PAYMENT_PENDING') booking.status = 'CONFIRMED';
      if (booking.status !== 'CONFIRMED') {
        throw new AppException(
          'BUSINESS_RULE_VIOLATION',
          `Cannot confirm booking with status ${booking.status}`,
        );
      }
      return { bookingRef, ...booking };
    }),
    fail: jest.fn(),
  };

  const post = (path: string, body: string, headers = {}) =>
    fetch(`${baseUrl}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body,
    });

  beforeAll(async () => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    payments = fakePayments();
    events = fakePaymentEvents();

    const moduleRef = await Test.createTestingModule({
      controllers: [
        CheckoutController,
        WebhooksController,
        MockCheckoutController,
      ],
      providers: [
        CheckoutService,
        WebhookService,
        { provide: PAYMENT_CONFIG, useValue: TEST_CONFIG },
        { provide: PAYMENT_GATEWAY, useClass: MockPaymentGateway },
        { provide: BookingClient, useValue: bookingClient },
        { provide: getRepositoryToken(Payment), useValue: payments },
        { provide: getRepositoryToken(PaymentEvent), useValue: events },
      ],
    }).compile();

    app = moduleRef.createNestApplication({ logger: false, rawBody: true });
    app.setGlobalPrefix('api');
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    app.useGlobalFilters(new HttpExceptionFilter());
    await app.listen(0);
    baseUrl = (await app.getUrl()).replace('[::1]', 'localhost');
  });

  afterAll(async () => {
    await app.close();
    jest.restoreAllMocks();
  });

  it('takes a booking from HOLDING to CONFIRMED, and a replayed webhook changes nothing', async () => {
    // 1. Start checkout.
    const checkout = await post(
      '/api/payments/checkout',
      JSON.stringify({ bookingRef: 'REF0000001', email: 'guest@example.com' }),
    );
    expect(checkout.status).toBe(200);
    const { checkoutUrl, amountCents } = (await checkout.json()) as {
      checkoutUrl: string;
      amountCents: number;
    };
    expect(amountCents).toBe(2500);
    expect(booking.status).toBe('PAYMENT_PENDING');
    const sessionId = checkoutUrl.split('/').pop() as string;

    // 2. The mock checkout page shows the session.
    const page = await fetch(
      `${baseUrl}/api/payments/mock-checkout/${sessionId}`,
    );
    expect(page.status).toBe(200);
    expect(await page.json()).toMatchObject({
      bookingRef: 'REF0000001',
      status: PaymentStatus.CREATED,
      returnUrls: {
        success: 'http://web.test/bookings/REF0000001?payment=success',
      },
    });

    // 3. Pay: the signed event goes through the webhook handling.
    const paid = await post(
      `/api/payments/mock-checkout/${sessionId}/pay`,
      '{}',
    );
    expect(paid.status).toBe(200);
    const { result, event, signature } = (await paid.json()) as {
      result: { outcome: string };
      event: unknown;
      signature: string;
    };
    expect(result.outcome).toBe('CONFIRMED');
    expect(booking.status).toBe('CONFIRMED');
    expect(payments.rows[0].status).toBe(PaymentStatus.SUCCEEDED);

    // 4. Replay the same signed event at the public webhook endpoint.
    const before = { payments: payments.snapshot(), events: events.snapshot() };
    const replay = await post('/api/payments/webhook', JSON.stringify(event), {
      'stripe-signature': signature,
    });
    expect(replay.status).toBe(200);
    expect(await replay.json()).toMatchObject({
      duplicate: true,
      outcome: 'CONFIRMED',
    });
    expect(bookingClient.confirm).toHaveBeenCalledTimes(1);
    expect(payments.snapshot()).toEqual(before.payments);
    expect(events.snapshot()).toEqual(before.events);
  });

  it('verifies the signature over the exact bytes received', async () => {
    const payload = JSON.stringify({
      id: 'evt_spacing',
      type: 'charge.refunded',
      data: { object: { object: 'charge', id: 'ch_1' } },
    });
    const signature = signPayload(payload, WEBHOOK_SECRET);

    // Same JSON, different bytes: a parsed-and-reserialised body would pass.
    const respaced = await post(
      '/api/payments/webhook',
      payload.replace(/,/g, ', '),
      { 'stripe-signature': signature },
    );
    expect(respaced.status).toBe(400);

    const exact = await post('/api/payments/webhook', payload, {
      'stripe-signature': signature,
    });
    expect(exact.status).toBe(200);
  });

  it('refuses an unsigned webhook with 400', async () => {
    const res = await post('/api/payments/webhook', '{"id":"evt_x"}');
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: 'Webhook signature missing' },
    });
  });

  it.each([
    ['an invalid email', { bookingRef: 'REF0000001', email: 'nope' }],
    ['a reference with symbols', { bookingRef: '../x', email: 'a@b.com' }],
    [
      'an amount (never accepted from the client)',
      { bookingRef: 'REF0000001', email: 'a@b.com', amountCents: 1 },
    ],
  ])('refuses a checkout with %s (400)', async (_label, body) => {
    const res = await post('/api/payments/checkout', JSON.stringify(body));
    expect(res.status).toBe(400);
  });

  it('answers 404 for an unknown mock session or action', async () => {
    expect(
      (await fetch(`${baseUrl}/api/payments/mock-checkout/cs_none`)).status,
    ).toBe(404);
    const sessionId = payments.rows[0].providerSessionId;
    expect(
      (await post(`/api/payments/mock-checkout/${sessionId}/refund`, '{}'))
        .status,
    ).toBe(404);
  });
});
