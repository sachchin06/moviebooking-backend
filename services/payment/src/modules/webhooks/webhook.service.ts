import { IncomingHttpHeaders } from 'http';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Not, Repository } from 'typeorm';
import { AppException, throwError } from '@moviebooking/common';
import {
  BookingStatus,
  Payment,
  PaymentEvent,
  PaymentStatus,
  RefundStatus,
  isDuplicateKeyError,
} from '@moviebooking/database';
import { BookingClient, BookingTimingDto } from '../../clients/booking.client';
import {
  PAYMENT_GATEWAY,
  PaymentGateway,
  ProviderEvent,
} from '../../gateway/payment-gateway';
import { EVENT_TYPES } from '../../gateway/stripe-event';

/** What handling an event did. Stored on the event row. */
export type WebhookOutcome =
  /** The booking is confirmed and this payment counts as its payment. */
  | 'CONFIRMED'
  /** Money was taken but the booking could not be confirmed: refund it. */
  | 'REFUND_REQUIRED'
  /** The payment failed or the session expired, and the booking was failed. */
  | 'FAILED'
  | 'EXPIRED'
  /** The session completed with a payment method that settles later. */
  | 'AWAITING_PAYMENT'
  /** No payment has this session ID. */
  | 'UNKNOWN_SESSION'
  /** The payment had already reached a final state. */
  | 'ALREADY_SETTLED'
  /** An event type the service does not act on. */
  | 'IGNORED';

export interface WebhookResult {
  eventId: string;
  duplicate: boolean;
  outcome: string | null;
}

const MAX_REASON_LENGTH = 255;

const HANDLED_TYPES = new Set<string>(Object.values(EVENT_TYPES));

/**
 * Handles payment provider webhooks.
 *
 * 1. The signature is checked over the raw body (400 if it fails).
 * 2. The event is recorded once per (provider, event_id). If it was already
 *    processed, nothing else happens: replaying an event changes nothing.
 * 3. The event is applied: confirm or fail the booking, then update the payment.
 * 4. The event is marked processed with its outcome.
 *
 * If the booking service cannot answer, step 3 throws 503 and the event stays
 * unprocessed, so the provider's retry handles it. Every step is safe to repeat:
 * the booking transitions are idempotent and the payment updates are conditional.
 */
@Injectable()
export class WebhookService {
  private readonly logger = new Logger(WebhookService.name);

  constructor(
    @InjectRepository(Payment)
    private readonly payments: Repository<Payment>,
    @InjectRepository(PaymentEvent)
    private readonly events: Repository<PaymentEvent>,
    private readonly bookingClient: BookingClient,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
  ) {}

  async handle(
    rawBody: Buffer | undefined,
    headers: IncomingHttpHeaders,
  ): Promise<WebhookResult> {
    if (!rawBody || rawBody.length === 0) {
      throwError('VALIDATION_ERROR', 'Webhook body missing');
    }

    const event = this.gateway.parseWebhook(rawBody, headers);
    const record = await this.record(event);

    if (record.processedAt) {
      this.logger.debug(`Event ${event.id} already processed, skipping`);
      return { eventId: event.id, duplicate: true, outcome: record.outcome };
    }

    const outcome = await this.apply(event);
    await this.events.update(
      { id: record.id },
      { outcome, processedAt: new Date() },
    );
    this.logger.log(`Event ${event.id} (${event.type}): ${outcome}`);
    return { eventId: event.id, duplicate: false, outcome };
  }

  /** The event's row, inserting it the first time the event is seen. */
  private async record(event: ProviderEvent): Promise<PaymentEvent> {
    const where = { provider: this.gateway.provider, eventId: event.id };
    const existing = await this.events.findOne({ where });
    if (existing) return existing;

    try {
      return await this.events.save(
        this.events.create({
          ...where,
          eventType: event.type,
          providerSessionId: event.sessionId,
          payloadJson: event.payload,
          outcome: null,
          processedAt: null,
        }),
      );
    } catch (error) {
      // The same event delivered twice at once: the other delivery inserted it.
      if (!isDuplicateKeyError(error)) throw error;
      return this.events.findOneOrFail({ where });
    }
  }

  private async apply(event: ProviderEvent): Promise<WebhookOutcome> {
    if (!HANDLED_TYPES.has(event.type)) return 'IGNORED';

    const payment = await this.findPayment(event);
    if (!payment) return 'UNKNOWN_SESSION';

    switch (event.type) {
      case EVENT_TYPES.SESSION_COMPLETED:
        // "unpaid" means a delayed payment method: wait for async_payment_*.
        return event.paymentStatus === 'paid'
          ? this.settlePaid(payment)
          : 'AWAITING_PAYMENT';
      case EVENT_TYPES.ASYNC_PAYMENT_SUCCEEDED:
        return this.settlePaid(payment);
      case EVENT_TYPES.ASYNC_PAYMENT_FAILED:
        return this.close(payment, PaymentStatus.FAILED);
      default: // EVENT_TYPES.SESSION_EXPIRED
        return this.close(payment, PaymentStatus.EXPIRED);
    }
  }

  /** Money was taken: confirm the booking, or record that a refund is needed. */
  private async settlePaid(payment: Payment): Promise<WebhookOutcome> {
    if (payment.status === PaymentStatus.SUCCEEDED) return 'ALREADY_SETTLED';

    const paidAt = new Date();
    let confirmation: BookingTimingDto | null;
    try {
      confirmation = await this.bookingClient.confirm(payment.bookingRef);
    } catch (error) {
      // Booking expired, failed or under review: it will not be confirmed.
      if (isStateRefusal(error)) {
        return this.requireRefund(
          payment,
          paidAt,
          `Booking could not be confirmed: ${error.message}`,
        );
      }
      throw error;
    }

    if (!confirmation) {
      return this.requireRefund(payment, paidAt, 'Booking not found');
    }
    if (confirmation.status === BookingStatus.PENDING_REVIEW) {
      return this.requireRefund(
        payment,
        paidAt,
        'Paid after the payment deadline; the seats were released',
      );
    }
    if (confirmation.status !== BookingStatus.CONFIRMED) {
      return this.requireRefund(
        payment,
        paidAt,
        `Booking is ${confirmation.status} after confirmation`,
      );
    }

    try {
      await this.payments.update(
        { id: payment.id, status: Not(PaymentStatus.SUCCEEDED) },
        { status: PaymentStatus.SUCCEEDED, paidAt },
      );
    } catch (error) {
      // idx_payments_one_paid_per_booking: another payment already paid for this
      // booking, so this one is a second charge.
      if (!isDuplicateKeyError(error)) throw error;
      return this.requireRefund(
        payment,
        paidAt,
        'Booking was already paid by another payment',
      );
    }
    return 'CONFIRMED';
  }

  /** The session ended without a payment: fail the booking and close the payment. */
  private async close(
    payment: Payment,
    status: PaymentStatus.FAILED | PaymentStatus.EXPIRED,
  ): Promise<WebhookOutcome> {
    // Only the open session may end the booking. One closed earlier (for example
    // replaced by a new session) must not fail a booking that is still being paid.
    if (payment.status !== PaymentStatus.CREATED) return 'ALREADY_SETTLED';

    try {
      await this.bookingClient.fail(payment.bookingRef);
    } catch (error) {
      // Already EXPIRED, FAILED or CONFIRMED: nothing more to release.
      if (!isStateRefusal(error)) throw error;
    }

    await this.payments.update(
      { id: payment.id, status: PaymentStatus.CREATED },
      { status },
    );
    return status === PaymentStatus.FAILED ? 'FAILED' : 'EXPIRED';
  }

  private async requireRefund(
    payment: Payment,
    paidAt: Date,
    reason: string,
  ): Promise<WebhookOutcome> {
    await this.payments.update(
      { id: payment.id },
      {
        status: PaymentStatus.SUCCEEDED,
        paidAt,
        refundStatus: RefundStatus.REQUIRED,
        reviewReason: reason.slice(0, MAX_REASON_LENGTH),
      },
    );
    this.logger.warn(
      `Payment ${payment.providerSessionId} for booking ${payment.bookingRef} needs a refund: ${reason}`,
    );
    return 'REFUND_REQUIRED';
  }

  private async findPayment(event: ProviderEvent): Promise<Payment | null> {
    const payment = event.sessionId
      ? await this.payments.findOne({
          where: { providerSessionId: event.sessionId },
        })
      : null;
    if (!payment) {
      this.logger.warn(
        `Event ${event.id} (${event.type}) matches no payment (session ${event.sessionId ?? 'none'})`,
      );
    }
    return payment;
  }
}

/** A 409 or 422 from the booking service: a definite "not in this state". */
function isStateRefusal(error: unknown): error is AppException {
  return (
    error instanceof AppException &&
    (error.getStatus() === 409 || error.getStatus() === 422)
  );
}
