import { Entity, Column, Index } from 'typeorm';
import { BaseEntity } from './base.entity';
import { PaymentProvider } from '../enums';

/**
 * PaymentEvent — one webhook event received from the payment provider.
 * The unique (provider, event_id) index makes each event count once: a redelivered
 * event finds its row, and is skipped if processed_at is set.
 */
@Entity('payment_events')
@Index('idx_payment_events_provider_event', ['provider', 'eventId'], {
  unique: true,
})
@Index('idx_payment_events_session', ['providerSessionId'])
export class PaymentEvent extends BaseEntity {
  @Column({ type: 'varchar', length: 20 })
  provider: PaymentProvider;

  @Column({ name: 'event_id', type: 'varchar', length: 255 })
  eventId: string;

  @Column({ name: 'event_type', type: 'varchar', length: 100 })
  eventType: string;

  @Column({
    name: 'provider_session_id',
    type: 'varchar',
    length: 255,
    nullable: true,
  })
  providerSessionId: string | null;

  @Column({ name: 'payload_json', type: 'nvarchar', length: 'MAX' })
  payloadJson: string;

  /** What handling the event did, e.g. CONFIRMED or REFUND_REQUIRED. Set with processed_at. */
  @Column({ type: 'varchar', length: 50, nullable: true })
  outcome: string | null;

  @Column({ name: 'processed_at', type: 'datetime2', nullable: true })
  processedAt: Date | null;
}
