import { AppException } from '@moviebooking/common';
import {
  Payment,
  PaymentProvider,
  PaymentStatus,
} from '@moviebooking/database';
import { BookingClient, BookingDto } from '../../clients/booking.client';
import { PaymentGateway } from '../../gateway/payment-gateway';
import { FakeRepository, fakePayments } from '../../testing/fake-repository';
import { expectAppError } from '../../testing/test-helpers';
import { CheckoutService } from './checkout.service';

const MINUTE = 60_000;
const DTO = { bookingRef: 'REF0000001', email: 'guest@example.com' };

function booking(overrides: Partial<BookingDto> = {}): BookingDto {
  return {
    id: 7,
    bookingRef: 'REF0000001',
    showId: 3,
    email: 'Guest@Example.com',
    status: 'HOLDING',
    totalAmountCents: 2500,
    currency: 'GBP',
    holdExpiresAt: null,
    paymentExpiresAt: null,
    activeExpiresAt: null,
    remainingSeconds: 0,
    ...overrides,
  };
}

function openPayment(overrides: Partial<Payment> = {}): Payment {
  return {
    bookingId: 7,
    bookingRef: 'REF0000001',
    provider: PaymentProvider.MOCK,
    providerSessionId: 'cs_existing',
    checkoutUrl: 'http://payments.test/api/payments/mock-checkout/cs_existing',
    status: PaymentStatus.CREATED,
    amountCents: 2500,
    currency: 'GBP',
    expiresAt: new Date(Date.now() + 5 * MINUTE),
    paidAt: null,
    refundStatus: null,
    reviewReason: null,
    ...overrides,
  } as Payment;
}

function build(options: { booking?: BookingDto | null } = {}) {
  const payments = fakePayments();
  const deadline = new Date(Date.now() + 10 * MINUTE).toISOString();
  const bookingClient = {
    getBooking: jest
      .fn()
      .mockResolvedValue(
        options.booking === undefined ? booking() : options.booking,
      ),
    markPaymentPending: jest.fn().mockResolvedValue({
      bookingRef: 'REF0000001',
      status: 'PAYMENT_PENDING',
      paymentExpiresAt: deadline,
    }),
  };
  let sessions = 0;
  const gateway = {
    provider: PaymentProvider.MOCK,
    createCheckoutSession: jest.fn(async (req: { expiresAt: Date }) => {
      sessions += 1;
      return {
        sessionId: `cs_new_${sessions}`,
        url: `http://payments.test/api/payments/mock-checkout/cs_new_${sessions}`,
        expiresAt: req.expiresAt,
      };
    }),
  };
  const service = new CheckoutService(
    payments.asRepository(),
    bookingClient as unknown as BookingClient,
    gateway as unknown as PaymentGateway,
  );
  return { service, payments, bookingClient, gateway, deadline };
}

async function seed(payments: FakeRepository<Payment>, payment: Payment) {
  return payments.save(payment);
}

describe('CheckoutService', () => {
  it('marks the booking payment pending, opens a session for the booking total and stores it', async () => {
    const { service, payments, bookingClient, gateway, deadline } = build();

    const result = await service.startCheckout(DTO);

    expect(bookingClient.markPaymentPending).toHaveBeenCalledWith('REF0000001');
    expect(gateway.createCheckoutSession).toHaveBeenCalledWith({
      bookingRef: 'REF0000001',
      email: 'Guest@Example.com',
      amountCents: 2500,
      currency: 'GBP',
      expiresAt: new Date(deadline),
    });
    expect(result).toEqual({
      bookingRef: 'REF0000001',
      checkoutUrl: 'http://payments.test/api/payments/mock-checkout/cs_new_1',
      amountCents: 2500,
      currency: 'GBP',
      expiresAt: deadline,
    });
    expect(payments.snapshot()).toEqual([
      expect.objectContaining({
        bookingId: 7,
        bookingRef: 'REF0000001',
        provider: PaymentProvider.MOCK,
        providerSessionId: 'cs_new_1',
        status: PaymentStatus.CREATED,
        amountCents: 2500,
        currency: 'GBP',
        expiresAt: new Date(deadline),
      }),
    ]);
  });

  it('matches the email case-insensitively and ignores surrounding spaces', async () => {
    const { service } = build();
    await expect(
      service.startCheckout({ ...DTO, email: '  GUEST@example.COM ' }),
    ).resolves.toBeDefined();
  });

  it('answers 404 for a wrong email, exactly as for a missing booking', async () => {
    const wrong = await expectAppError(
      build().service.startCheckout({ ...DTO, email: 'someone@else.com' }),
      404,
    );
    const missing = await expectAppError(
      build({ booking: null }).service.startCheckout(DTO),
      404,
    );
    expect(wrong.getResponse()).toEqual(missing.getResponse());
  });

  it.each(['CONFIRMED', 'FAILED', 'EXPIRED', 'PENDING_REVIEW'])(
    'refuses a %s booking with 422 without touching it',
    async (status) => {
      const { service, bookingClient } = build({
        booking: booking({ status }),
      });
      const error = await expectAppError(service.startCheckout(DTO), 422);
      expect(error.message).toBe(
        `Booking is ${status}, payment cannot be started`,
      );
      expect(bookingClient.markPaymentPending).not.toHaveBeenCalled();
    },
  );

  it('returns the open session when asked again, without a new session or transition', async () => {
    const { service, payments, bookingClient, gateway } = build({
      booking: booking({ status: 'PAYMENT_PENDING' }),
    });
    const existing = await seed(payments, openPayment());

    const result = await service.startCheckout(DTO);

    expect(result.checkoutUrl).toBe(existing.checkoutUrl);
    expect(bookingClient.markPaymentPending).not.toHaveBeenCalled();
    expect(gateway.createCheckoutSession).not.toHaveBeenCalled();
    expect(payments.rows).toHaveLength(1);
  });

  it('closes an open session whose time is up and opens a new one', async () => {
    const { service, payments } = build({
      booking: booking({ status: 'PAYMENT_PENDING' }),
    });
    const stale = await seed(
      payments,
      openPayment({ expiresAt: new Date(Date.now() - MINUTE) }),
    );

    const result = await service.startCheckout(DTO);

    expect(result.checkoutUrl).toContain('cs_new_1');
    const rows = payments.snapshot();
    expect(rows.find((p) => p.id === stale.id)?.status).toBe(
      PaymentStatus.EXPIRED,
    );
    expect(rows.filter((p) => p.status === PaymentStatus.CREATED)).toHaveLength(
      1,
    );
  });

  it('passes on a 422 from the booking service (for example an expired hold)', async () => {
    const { service, bookingClient, gateway } = build();
    bookingClient.markPaymentPending.mockRejectedValue(
      new AppException('BUSINESS_RULE_VIOLATION', 'Hold has already expired'),
    );

    const error = await expectAppError(service.startCheckout(DTO), 422);

    expect(error.message).toBe('Hold has already expired');
    expect(gateway.createCheckoutSession).not.toHaveBeenCalled();
  });

  it('answers 404 if the booking disappears between the read and the transition', async () => {
    const { service, bookingClient } = build();
    bookingClient.markPaymentPending.mockResolvedValue(null);
    await expectAppError(service.startCheckout(DTO), 404);
  });

  it.each([
    ['no payment deadline', null],
    ['a deadline already passed', new Date(Date.now() - 1000).toISOString()],
  ])('refuses %s with 422', async (_label, paymentExpiresAt) => {
    const { service, bookingClient, gateway } = build();
    bookingClient.markPaymentPending.mockResolvedValue({
      bookingRef: 'REF0000001',
      status: 'PAYMENT_PENDING',
      paymentExpiresAt,
    });

    const error = await expectAppError(service.startCheckout(DTO), 422);

    expect(error.message).toBe('The payment window has closed');
    expect(gateway.createCheckoutSession).not.toHaveBeenCalled();
  });

  it('returns the session a concurrent request stored first', async () => {
    const { service, payments } = build();
    // The other request's row lands after this request checked for one.
    jest.spyOn(payments, 'findOne').mockResolvedValueOnce(null);
    const winner = await seed(payments, openPayment());

    const result = await service.startCheckout(DTO);

    expect(result.checkoutUrl).toBe(winner.checkoutUrl);
    expect(payments.rows).toHaveLength(1);
  });

  it('rethrows a duplicate key when no open session can be found afterwards', async () => {
    const { service, payments } = build();
    await seed(
      payments,
      openPayment({
        providerSessionId: 'cs_new_1',
        status: PaymentStatus.EXPIRED,
      }),
    );

    await expect(service.startCheckout(DTO)).rejects.toMatchObject({
      number: 2601,
    });
  });

  it('rethrows other database errors', async () => {
    const { service, payments } = build();
    jest
      .spyOn(payments, 'save')
      .mockRejectedValue(new Error('connection lost'));
    await expect(service.startCheckout(DTO)).rejects.toThrow('connection lost');
  });
});
