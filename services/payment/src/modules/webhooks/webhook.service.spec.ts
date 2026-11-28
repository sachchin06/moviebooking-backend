import { Logger } from '@nestjs/common';
import { AppException } from '@moviebooking/common';
import {
  Payment,
  PaymentProvider,
  PaymentStatus,
  RefundStatus,
} from '@moviebooking/database';
import { BookingClient } from '../../clients/booking.client';
import {
  createMockEvent,
  MockPaymentGateway,
} from '../../gateway/mock-payment.gateway';
import { EVENT_TYPES } from '../../gateway/stripe-event';
import { signPayload } from '../../gateway/stripe-signature';
import {
  FakeRepository,
  fakePaymentEvents,
  fakePayments,
} from '../../testing/fake-repository';
import {
  TEST_CONFIG,
  WEBHOOK_SECRET,
  duplicateKeyError,
  expectAppError,
} from '../../testing/test-helpers';
import { WebhookService } from './webhook.service';

const SESSION = {
  sessionId: 'cs_mock_1',
  bookingRef: 'REF0000001',
  amountCents: 2500,
  currency: 'GBP',
};

const timing = (status: string) => ({
  bookingRef: 'REF0000001',
  status,
  holdExpiresAt: null,
  paymentExpiresAt: null,
  activeExpiresAt: null,
  remainingSeconds: 0,
});

function payment(overrides: Partial<Payment> = {}): Payment {
  return {
    bookingId: 7,
    bookingRef: 'REF0000001',
    provider: PaymentProvider.MOCK,
    providerSessionId: 'cs_mock_1',
    checkoutUrl: 'http://payments.test/api/payments/mock-checkout/cs_mock_1',
    status: PaymentStatus.CREATED,
    amountCents: 2500,
    currency: 'GBP',
    expiresAt: new Date(Date.now() + 600_000),
    paidAt: null,
    refundStatus: null,
    reviewReason: null,
    ...overrides,
  } as Payment;
}

/** A signed webhook request, as the provider would send it. */
function delivery(
  type: string,
  paymentStatus: 'paid' | 'unpaid' = 'paid',
  session = SESSION,
) {
  const { payload, signature } = createMockEvent(
    type,
    session,
    paymentStatus,
    WEBHOOK_SECRET,
  );
  return {
    body: Buffer.from(payload),
    headers: { 'stripe-signature': signature },
  };
}

async function build(seed: Payment[] = [payment()]) {
  const payments: FakeRepository<Payment> = fakePayments();
  for (const p of seed) await payments.save(p);
  const events = fakePaymentEvents();
  const bookingClient = {
    confirm: jest.fn().mockResolvedValue(timing('CONFIRMED')),
    fail: jest.fn().mockResolvedValue(timing('FAILED')),
  };
  const service = new WebhookService(
    payments.asRepository(),
    events.asRepository(),
    bookingClient as unknown as BookingClient,
    new MockPaymentGateway(TEST_CONFIG),
  );
  const send = (d: ReturnType<typeof delivery>) =>
    service.handle(d.body, d.headers);
  return { service, payments, events, bookingClient, send };
}

const unprocessable = (message: string) =>
  new AppException('BUSINESS_RULE_VIOLATION', message);

describe('WebhookService', () => {
  beforeEach(() => {
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
  });
  afterEach(() => jest.restoreAllMocks());

  describe('a completed, paid session', () => {
    it('confirms the booking, marks the payment SUCCEEDED and records the event as processed', async () => {
      const { payments, events, bookingClient, send } = await build();
      const d = delivery(EVENT_TYPES.SESSION_COMPLETED);

      const result = await send(d);

      expect(result).toEqual({
        eventId: expect.stringMatching(/^evt_mock_/),
        duplicate: false,
        outcome: 'CONFIRMED',
      });
      expect(bookingClient.confirm).toHaveBeenCalledWith('REF0000001');
      expect(payments.rows[0]).toMatchObject({
        status: PaymentStatus.SUCCEEDED,
        paidAt: expect.any(Date),
        refundStatus: null,
      });
      expect(events.rows).toEqual([
        expect.objectContaining({
          provider: PaymentProvider.MOCK,
          eventId: result.eventId,
          eventType: EVENT_TYPES.SESSION_COMPLETED,
          providerSessionId: 'cs_mock_1',
          payloadJson: d.body.toString(),
          outcome: 'CONFIRMED',
          processedAt: expect.any(Date),
        }),
      ]);
    });

    it('changes nothing when the same event is delivered again', async () => {
      const { payments, events, bookingClient, send } = await build();
      const d = delivery(EVENT_TYPES.SESSION_COMPLETED);
      await send(d);
      const paymentsBefore = payments.snapshot();
      const eventsBefore = events.snapshot();

      const replay = await send(d);

      expect(replay).toMatchObject({ duplicate: true, outcome: 'CONFIRMED' });
      expect(bookingClient.confirm).toHaveBeenCalledTimes(1);
      expect(payments.snapshot()).toEqual(paymentsBefore);
      expect(events.snapshot()).toEqual(eventsBefore);
    });

    it('treats a second event for an already paid session as settled, without confirming again', async () => {
      const { bookingClient, send } = await build();
      await send(delivery(EVENT_TYPES.SESSION_COMPLETED));

      const second = await send(delivery(EVENT_TYPES.ASYNC_PAYMENT_SUCCEEDED));

      expect(second).toMatchObject({
        duplicate: false,
        outcome: 'ALREADY_SETTLED',
      });
      expect(bookingClient.confirm).toHaveBeenCalledTimes(1);
    });

    it('confirms a payment whose session this service had already closed (paid just before the close)', async () => {
      const { payments, send } = await build([
        payment({ status: PaymentStatus.EXPIRED }),
      ]);
      const result = await send(delivery(EVENT_TYPES.SESSION_COMPLETED));
      expect(result.outcome).toBe('CONFIRMED');
      expect(payments.rows[0].status).toBe(PaymentStatus.SUCCEEDED);
    });
  });

  describe('money taken but the booking not confirmed: a refund is recorded', () => {
    it('when the booking service moves the booking to PENDING_REVIEW (paid after the deadline)', async () => {
      const { payments, bookingClient, send } = await build();
      bookingClient.confirm.mockResolvedValue(timing('PENDING_REVIEW'));

      const result = await send(delivery(EVENT_TYPES.SESSION_COMPLETED));

      expect(result.outcome).toBe('REFUND_REQUIRED');
      expect(payments.rows[0]).toMatchObject({
        status: PaymentStatus.SUCCEEDED,
        paidAt: expect.any(Date),
        refundStatus: RefundStatus.REQUIRED,
        reviewReason:
          'Paid after the payment deadline; the seats were released',
      });
    });

    it('when the booking service refuses to confirm (422, for example already EXPIRED)', async () => {
      const { payments, bookingClient, send } = await build();
      bookingClient.confirm.mockRejectedValue(
        unprocessable('Cannot confirm booking with status EXPIRED'),
      );

      const result = await send(delivery(EVENT_TYPES.SESSION_COMPLETED));

      expect(result.outcome).toBe('REFUND_REQUIRED');
      expect(payments.rows[0].reviewReason).toBe(
        'Booking could not be confirmed: Cannot confirm booking with status EXPIRED',
      );
    });

    it('when the booking no longer exists', async () => {
      const { payments, bookingClient, send } = await build();
      bookingClient.confirm.mockResolvedValue(null);
      await send(delivery(EVENT_TYPES.SESSION_COMPLETED));
      expect(payments.rows[0]).toMatchObject({
        refundStatus: RefundStatus.REQUIRED,
        reviewReason: 'Booking not found',
      });
    });

    it('when the booking ends in any status other than CONFIRMED', async () => {
      const { payments, bookingClient, send } = await build();
      bookingClient.confirm.mockResolvedValue(timing('FAILED'));
      await send(delivery(EVENT_TYPES.SESSION_COMPLETED));
      expect(payments.rows[0].reviewReason).toBe(
        'Booking is FAILED after confirmation',
      );
    });

    it('when another payment already paid for the booking (a second charge)', async () => {
      const { payments, send } = await build([
        payment({
          providerSessionId: 'cs_mock_first',
          status: PaymentStatus.SUCCEEDED,
          paidAt: new Date(),
        }),
        payment({ status: PaymentStatus.EXPIRED }),
      ]);

      const result = await send(delivery(EVENT_TYPES.SESSION_COMPLETED));

      expect(result.outcome).toBe('REFUND_REQUIRED');
      const second = payments.rows.find(
        (p) => p.providerSessionId === 'cs_mock_1',
      );
      expect(second).toMatchObject({
        status: PaymentStatus.SUCCEEDED,
        refundStatus: RefundStatus.REQUIRED,
        reviewReason: 'Booking was already paid by another payment',
      });
    });

    it('truncates a long reason to the column size', async () => {
      const { payments, bookingClient, send } = await build();
      bookingClient.confirm.mockRejectedValue(unprocessable('x'.repeat(400)));
      await send(delivery(EVENT_TYPES.SESSION_COMPLETED));
      expect(payments.rows[0].reviewReason).toHaveLength(255);
    });
  });

  describe('when the booking service cannot answer', () => {
    it('answers 503 and leaves the event unprocessed, so the provider retry handles it once', async () => {
      const { payments, events, bookingClient, send } = await build();
      bookingClient.confirm.mockRejectedValueOnce(
        new AppException('SERVICE_UNAVAILABLE'),
      );
      const d = delivery(EVENT_TYPES.SESSION_COMPLETED);

      await expectAppError(send(d), 503);
      expect(payments.rows[0].status).toBe(PaymentStatus.CREATED);
      expect(events.rows[0].processedAt).toBeNull();

      const retry = await send(d);

      expect(retry).toMatchObject({ duplicate: false, outcome: 'CONFIRMED' });
      expect(events.rows).toHaveLength(1);
      expect(payments.rows[0].status).toBe(PaymentStatus.SUCCEEDED);
    });

    it('does not close the payment if failing the booking cannot be done', async () => {
      const { payments, bookingClient, send } = await build();
      bookingClient.fail.mockRejectedValue(
        new AppException('SERVICE_UNAVAILABLE'),
      );
      await expectAppError(send(delivery(EVENT_TYPES.SESSION_EXPIRED)), 503);
      expect(payments.rows[0].status).toBe(PaymentStatus.CREATED);
    });
  });

  describe('a delayed payment method', () => {
    it('waits on a completed but unpaid session, then confirms on async_payment_succeeded', async () => {
      const { payments, bookingClient, send } = await build();

      const completed = await send(
        delivery(EVENT_TYPES.SESSION_COMPLETED, 'unpaid'),
      );
      expect(completed.outcome).toBe('AWAITING_PAYMENT');
      expect(bookingClient.confirm).not.toHaveBeenCalled();
      expect(payments.rows[0].status).toBe(PaymentStatus.CREATED);

      const succeeded = await send(
        delivery(EVENT_TYPES.ASYNC_PAYMENT_SUCCEEDED),
      );
      expect(succeeded.outcome).toBe('CONFIRMED');
    });

    it('fails the booking and the payment on async_payment_failed', async () => {
      const { payments, bookingClient, send } = await build();
      const result = await send(
        delivery(EVENT_TYPES.ASYNC_PAYMENT_FAILED, 'unpaid'),
      );
      expect(result.outcome).toBe('FAILED');
      expect(bookingClient.fail).toHaveBeenCalledWith('REF0000001');
      expect(payments.rows[0].status).toBe(PaymentStatus.FAILED);
    });
  });

  describe('an expired session', () => {
    it('fails the booking, releasing its seats, and marks the payment EXPIRED', async () => {
      const { payments, bookingClient, send } = await build();
      const result = await send(
        delivery(EVENT_TYPES.SESSION_EXPIRED, 'unpaid'),
      );
      expect(result.outcome).toBe('EXPIRED');
      expect(bookingClient.fail).toHaveBeenCalledWith('REF0000001');
      expect(payments.rows[0].status).toBe(PaymentStatus.EXPIRED);
    });

    it('still closes the payment when the booking has already ended (422)', async () => {
      const { payments, bookingClient, send } = await build();
      bookingClient.fail.mockRejectedValue(
        unprocessable('Cannot fail booking with status EXPIRED'),
      );
      const result = await send(
        delivery(EVENT_TYPES.SESSION_EXPIRED, 'unpaid'),
      );
      expect(result.outcome).toBe('EXPIRED');
      expect(payments.rows[0].status).toBe(PaymentStatus.EXPIRED);
    });

    it('leaves the booking alone if the session was already closed (a newer session may be open)', async () => {
      const { bookingClient, send } = await build([
        payment({ status: PaymentStatus.EXPIRED }),
      ]);
      const result = await send(
        delivery(EVENT_TYPES.SESSION_EXPIRED, 'unpaid'),
      );
      expect(result.outcome).toBe('ALREADY_SETTLED');
      expect(bookingClient.fail).not.toHaveBeenCalled();
    });
  });

  describe('events the service does not act on', () => {
    it('records an event for an unknown session as processed', async () => {
      const { bookingClient, events, send } = await build();
      const result = await send(
        delivery(EVENT_TYPES.SESSION_COMPLETED, 'paid', {
          ...SESSION,
          sessionId: 'cs_unknown',
        }),
      );
      expect(result.outcome).toBe('UNKNOWN_SESSION');
      expect(bookingClient.confirm).not.toHaveBeenCalled();
      expect(events.rows[0].processedAt).toEqual(expect.any(Date));
    });

    it('records an unknown session on expiry too', async () => {
      const { send } = await build();
      const result = await send(
        delivery(EVENT_TYPES.SESSION_EXPIRED, 'unpaid', {
          ...SESSION,
          sessionId: 'cs_unknown',
        }),
      );
      expect(result.outcome).toBe('UNKNOWN_SESSION');
    });

    it('ignores other event types', async () => {
      const { service, bookingClient, events } = await build();
      const payload = JSON.stringify({
        id: 'evt_other',
        type: 'charge.refunded',
        data: { object: { id: 'ch_1', object: 'charge' } },
      });
      const result = await service.handle(Buffer.from(payload), {
        'stripe-signature': signPayload(payload, WEBHOOK_SECRET),
      });
      expect(result.outcome).toBe('IGNORED');
      expect(bookingClient.confirm).not.toHaveBeenCalled();
      expect(events.rows[0].providerSessionId).toBeNull();
    });

    it('treats a paid event without a session ID as an unknown session', async () => {
      const { service } = await build();
      const payload = JSON.stringify({
        id: 'evt_no_session',
        type: EVENT_TYPES.SESSION_COMPLETED,
        data: { object: { object: 'charge', id: 'ch_1' } },
      });
      const result = await service.handle(Buffer.from(payload), {
        'stripe-signature': signPayload(payload, WEBHOOK_SECRET),
      });
      expect(result.outcome).toBe('UNKNOWN_SESSION');
    });
  });

  describe('requests that are refused', () => {
    it('refuses a bad signature with 400 and records nothing', async () => {
      const { events, bookingClient, send } = await build();
      const d = delivery(EVENT_TYPES.SESSION_COMPLETED);
      d.headers['stripe-signature'] = signPayload(
        d.body.toString(),
        'whsec_attacker_secret',
      );

      await expectAppError(send(d), 400);

      expect(events.rows).toHaveLength(0);
      expect(bookingClient.confirm).not.toHaveBeenCalled();
    });

    it.each([
      ['missing', undefined],
      ['empty', Buffer.alloc(0)],
    ])('refuses a %s body with 400', async (_label, body) => {
      const { service } = await build();
      const error = await expectAppError(service.handle(body, {}), 400);
      expect(error.message).toBe('Webhook body missing');
    });
  });

  describe('concurrent deliveries of one event', () => {
    it('uses the row the other delivery inserted', async () => {
      const { events, send } = await build();
      const d = delivery(EVENT_TYPES.SESSION_COMPLETED);
      await send(d);
      // This delivery checked before the first one had inserted its row.
      jest.spyOn(events, 'findOne').mockResolvedValueOnce(null);

      const result = await send(d);

      expect(result).toMatchObject({ duplicate: true, outcome: 'CONFIRMED' });
      expect(events.rows).toHaveLength(1);
    });

    it('rethrows other errors from recording the event', async () => {
      const { events, send } = await build();
      jest.spyOn(events, 'save').mockRejectedValue(new Error('disk full'));
      await expect(
        send(delivery(EVENT_TYPES.SESSION_COMPLETED)),
      ).rejects.toThrow('disk full');
    });

    it('rethrows other errors from updating the payment', async () => {
      const { payments, send } = await build();
      jest
        .spyOn(payments, 'update')
        .mockRejectedValueOnce(new Error('deadlock victim'));
      await expect(
        send(delivery(EVENT_TYPES.SESSION_COMPLETED)),
      ).rejects.toThrow('deadlock victim');
    });

    it('treats only duplicate keys as "already paid"', async () => {
      const { payments, send } = await build();
      jest.spyOn(payments, 'update').mockRejectedValueOnce(duplicateKeyError());
      const result = await send(delivery(EVENT_TYPES.SESSION_COMPLETED));
      expect(result.outcome).toBe('REFUND_REQUIRED');
    });
  });
});
