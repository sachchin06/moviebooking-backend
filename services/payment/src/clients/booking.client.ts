import { Injectable } from '@nestjs/common';
import { HttpService } from '@nestjs/axios';
import { BaseServiceClient } from '@moviebooking/common';

/** Booking as returned by Booking Service `GET /api/internal/bookings/:ref`. */
export interface BookingDto {
  id: number;
  bookingRef: string;
  showId: number;
  email: string;
  status: string;
  totalAmountCents: number;
  currency: string;
  holdExpiresAt: string | null;
  paymentExpiresAt: string | null;
  activeExpiresAt: string | null;
  remainingSeconds: number;
}

/** Result of a booking transition (mark-payment-pending, confirm, fail). */
export interface BookingTimingDto {
  bookingRef: string;
  status: string;
  holdExpiresAt: string | null;
  paymentExpiresAt: string | null;
  activeExpiresAt: string | null;
  remainingSeconds: number;
}

/**
 * Calls the Booking Service internal APIs.
 * - null: the booking does not exist (404)
 * - 422: the booking's state does not allow the transition (passed on)
 * - 503: the booking service could not answer
 */
@Injectable()
export class BookingClient extends BaseServiceClient {
  constructor(httpService: HttpService) {
    super(httpService, 'BookingClient');
  }

  getBooking(bookingRef: string): Promise<BookingDto | null> {
    return this.get<BookingDto>(`/api/internal/bookings/${ref(bookingRef)}`);
  }

  /** HOLDING → PAYMENT_PENDING; repeating it returns the current timing. */
  markPaymentPending(bookingRef: string): Promise<BookingTimingDto | null> {
    return this.post<BookingTimingDto>(
      `/api/internal/bookings/${ref(bookingRef)}/mark-payment-pending`,
      {},
    );
  }

  /** PAYMENT_PENDING → CONFIRMED, or PENDING_REVIEW when paid after the deadline. */
  confirm(bookingRef: string): Promise<BookingTimingDto | null> {
    return this.post<BookingTimingDto>(
      `/api/internal/bookings/${ref(bookingRef)}/confirm`,
      {},
    );
  }

  /** HOLDING or PAYMENT_PENDING → FAILED, releasing the seats. */
  fail(bookingRef: string): Promise<BookingTimingDto | null> {
    return this.post<BookingTimingDto>(
      `/api/internal/bookings/${ref(bookingRef)}/fail`,
      {},
    );
  }
}

/** Booking references come from guests and webhooks, so never put them in a URL raw. */
function ref(bookingRef: string): string {
  return encodeURIComponent(bookingRef);
}
