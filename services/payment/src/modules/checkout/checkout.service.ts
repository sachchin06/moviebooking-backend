import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { throwError } from '@moviebooking/common';
import {
  BookingStatus,
  Payment,
  PaymentStatus,
  isDuplicateKeyError,
} from '@moviebooking/database';
import { BookingClient, BookingDto } from '../../clients/booking.client';
import { PAYMENT_GATEWAY, PaymentGateway } from '../../gateway/payment-gateway';
import { CheckoutResponse, StartCheckoutDto } from './dto/start-checkout.dto';

/** Booking statuses from which a payment can still be started or resumed. */
const PAYABLE = new Set<string>([
  BookingStatus.HOLDING,
  BookingStatus.PAYMENT_PENDING,
]);

/**
 * Starts payment for a booking: moves it to PAYMENT_PENDING and opens a checkout
 * session for the amount the booking service holds (never an amount from the client).
 * Asking again while a session is open returns that session instead of a new one.
 */
@Injectable()
export class CheckoutService {
  private readonly logger = new Logger(CheckoutService.name);

  constructor(
    @InjectRepository(Payment)
    private readonly payments: Repository<Payment>,
    private readonly bookingClient: BookingClient,
    @Inject(PAYMENT_GATEWAY) private readonly gateway: PaymentGateway,
  ) {}

  async startCheckout(dto: StartCheckoutDto): Promise<CheckoutResponse> {
    const booking = await this.findGuestBooking(dto.bookingRef, dto.email);

    if (!PAYABLE.has(booking.status)) {
      throwError(
        'BUSINESS_RULE_VIOLATION',
        `Booking is ${booking.status}, payment cannot be started`,
      );
    }

    const open = await this.payments.findOne({
      where: { bookingId: booking.id, status: PaymentStatus.CREATED },
    });
    if (open && open.expiresAt > new Date()) {
      return this.toResponse(open);
    }
    if (open) {
      // Its time is up but the provider's "expired" event has not arrived yet. Close
      // it here so the filtered unique index lets a new session open; the late event
      // then finds it already closed and does nothing.
      await this.payments.update(
        { id: open.id, status: PaymentStatus.CREATED },
        { status: PaymentStatus.EXPIRED },
      );
    }

    // 422 from the booking service (hold expired, seats lost) is passed on as 422.
    const timing = await this.bookingClient.markPaymentPending(
      booking.bookingRef,
    );
    if (!timing) {
      throwError('NOT_FOUND', 'Booking not found');
    }
    const deadline = timing.paymentExpiresAt
      ? new Date(timing.paymentExpiresAt)
      : null;
    if (!deadline || deadline <= new Date()) {
      throwError('BUSINESS_RULE_VIOLATION', 'The payment window has closed');
    }

    const session = await this.gateway.createCheckoutSession({
      bookingRef: booking.bookingRef,
      email: booking.email,
      amountCents: booking.totalAmountCents,
      currency: booking.currency,
      expiresAt: deadline,
    });

    try {
      const payment = await this.payments.save(
        this.payments.create({
          bookingId: booking.id,
          bookingRef: booking.bookingRef,
          provider: this.gateway.provider,
          providerSessionId: session.sessionId,
          checkoutUrl: session.url,
          status: PaymentStatus.CREATED,
          amountCents: booking.totalAmountCents,
          currency: booking.currency,
          expiresAt: session.expiresAt,
          paidAt: null,
          refundStatus: null,
          reviewReason: null,
        }),
      );
      this.logger.log(
        `Checkout session ${session.sessionId} opened for booking ${booking.bookingRef}`,
      );
      return this.toResponse(payment);
    } catch (error) {
      if (!isDuplicateKeyError(error)) throw error;

      // A concurrent request opened a session first; return that one. The session
      // created here is never shown to anyone and closes on its own.
      const winner = await this.payments.findOne({
        where: { bookingId: booking.id, status: PaymentStatus.CREATED },
      });
      if (!winner) throw error;
      this.logger.debug(
        `Booking ${booking.bookingRef}: concurrent checkout, returning ${winner.providerSessionId}`,
      );
      return this.toResponse(winner);
    }
  }

  /**
   * The booking, if it exists and was made with this email. A wrong email gets the
   * same 404 as a missing booking, so the endpoint does not reveal which references exist.
   */
  private async findGuestBooking(
    bookingRef: string,
    email: string,
  ): Promise<BookingDto> {
    const booking = await this.bookingClient.getBooking(bookingRef);
    if (!booking || normalise(booking.email) !== normalise(email)) {
      throwError('NOT_FOUND', 'Booking not found');
    }
    return booking;
  }

  private toResponse(payment: Payment): CheckoutResponse {
    return {
      bookingRef: payment.bookingRef,
      checkoutUrl: payment.checkoutUrl,
      amountCents: payment.amountCents,
      currency: payment.currency,
      expiresAt: payment.expiresAt.toISOString(),
    };
  }
}

function normalise(email: string): string {
  return email.trim().toLowerCase();
}
