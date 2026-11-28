import { Entity, Column, Index } from 'typeorm';
import { BaseEntity } from './base.entity';
import { PaymentProvider, PaymentStatus, RefundStatus } from '../enums';

/**
 * Payment — one checkout session with the payment provider for one booking.
 * A booking can have several over time (an expired session, then a new one), but
 * only one CREATED at a time. booking_id has a foreign key to bookings, but no
 * relation is mapped: the payment service reads bookings through the booking service.
 */
@Entity('payments')
@Index('idx_payments_session', ['providerSessionId'], { unique: true })
@Index('idx_payments_booking', ['bookingId'])
@Index('idx_payments_status', ['status'])
@Index('idx_payments_refund_status', ['refundStatus'])
export class Payment extends BaseEntity {
  @Column({ name: 'booking_id', type: 'int' })
  bookingId: number;

  @Column({ name: 'booking_ref', type: 'varchar', length: 32 })
  bookingRef: string;

  @Column({ type: 'varchar', length: 20 })
  provider: PaymentProvider;

  @Column({ name: 'provider_session_id', type: 'varchar', length: 255 })
  providerSessionId: string;

  @Column({ name: 'checkout_url', type: 'varchar', length: 2048 })
  checkoutUrl: string;

  @Column({ type: 'varchar', length: 20, default: PaymentStatus.CREATED })
  status: PaymentStatus;

  @Column({ name: 'amount_cents', type: 'int' })
  amountCents: number;

  @Column({ type: 'char', length: 3 })
  currency: string;

  @Column({ name: 'expires_at', type: 'datetime2' })
  expiresAt: Date;

  @Column({ name: 'paid_at', type: 'datetime2', nullable: true })
  paidAt: Date | null;

  @Column({
    name: 'refund_status',
    type: 'varchar',
    length: 20,
    nullable: true,
  })
  refundStatus: RefundStatus | null;

  @Column({
    name: 'review_reason',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  reviewReason: string | null;
}
