import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * M7: Payment Service.
 *
 * - payments: one row per checkout session. The filtered unique index
 *   idx_payments_open_per_booking allows only one CREATED (open) session per booking,
 *   so two checkout requests at once cannot both open a session, and
 *   idx_payments_one_paid_per_booking lets only one payment per booking count as paid.
 * - payment_events: one row per webhook event. The unique (provider, event_id) index
 *   makes a redelivered event find its existing row instead of being handled twice.
 */
export class M7PaymentService1705017600000 implements MigrationInterface {
  name = 'M7PaymentService1705017600000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      CREATE TABLE payments (
        id INT IDENTITY(1,1) NOT NULL CONSTRAINT pk_payments PRIMARY KEY,
        booking_id INT NOT NULL,
        booking_ref VARCHAR(32) NOT NULL,
        provider VARCHAR(20) NOT NULL,
        provider_session_id VARCHAR(255) NOT NULL,
        checkout_url VARCHAR(2048) NOT NULL,
        status VARCHAR(20) NOT NULL CONSTRAINT df_payments_status DEFAULT 'CREATED',
        amount_cents INT NOT NULL,
        currency CHAR(3) NOT NULL,
        expires_at DATETIME2 NOT NULL,
        paid_at DATETIME2 NULL,
        refund_status VARCHAR(20) NULL,
        review_reason VARCHAR(255) NULL,
        created_at DATETIME2 NOT NULL CONSTRAINT df_payments_created_at DEFAULT GETDATE(),
        updated_at DATETIME2 NOT NULL CONSTRAINT df_payments_updated_at DEFAULT GETDATE(),
        deleted_at DATETIME2 NULL,
        -- Integrity only; the payment service reads bookings through the booking service.
        CONSTRAINT fk_payments_booking FOREIGN KEY (booking_id) REFERENCES bookings (id),
        CONSTRAINT ck_payments_status
          CHECK (status IN ('CREATED', 'SUCCEEDED', 'FAILED', 'EXPIRED')),
        CONSTRAINT ck_payments_refund_status
          CHECK (refund_status IS NULL OR refund_status = 'REQUIRED'),
        CONSTRAINT ck_payments_amount CHECK (amount_cents > 0)
      )
    `);

    await queryRunner.query(
      `CREATE UNIQUE INDEX idx_payments_session ON payments (provider_session_id)`,
    );
    await queryRunner.query(
      `CREATE INDEX idx_payments_booking ON payments (booking_id)`,
    );
    await queryRunner.query(
      `CREATE INDEX idx_payments_status ON payments (status)`,
    );
    await queryRunner.query(
      `CREATE INDEX idx_payments_refund_status ON payments (refund_status)`,
    );
    await queryRunner.query(`
      CREATE UNIQUE INDEX idx_payments_open_per_booking
      ON payments (booking_id)
      WHERE status = 'CREATED'
    `);
    // At most one payment per booking may count as its payment. A second successful
    // payment for the same booking (for example an old session paid after a new one)
    // cannot also be SUCCEEDED without a refund, so it is flagged for a refund instead.
    await queryRunner.query(`
      CREATE UNIQUE INDEX idx_payments_one_paid_per_booking
      ON payments (booking_id)
      WHERE status = 'SUCCEEDED' AND refund_status IS NULL
    `);

    await queryRunner.query(`
      CREATE TABLE payment_events (
        id INT IDENTITY(1,1) NOT NULL CONSTRAINT pk_payment_events PRIMARY KEY,
        provider VARCHAR(20) NOT NULL,
        event_id VARCHAR(255) NOT NULL,
        event_type VARCHAR(100) NOT NULL,
        provider_session_id VARCHAR(255) NULL,
        payload_json NVARCHAR(MAX) NOT NULL,
        outcome VARCHAR(50) NULL,
        processed_at DATETIME2 NULL,
        created_at DATETIME2 NOT NULL CONSTRAINT df_payment_events_created_at DEFAULT GETDATE(),
        updated_at DATETIME2 NOT NULL CONSTRAINT df_payment_events_updated_at DEFAULT GETDATE(),
        deleted_at DATETIME2 NULL
      )
    `);

    await queryRunner.query(`
      CREATE UNIQUE INDEX idx_payment_events_provider_event
      ON payment_events (provider, event_id)
    `);
    await queryRunner.query(
      `CREATE INDEX idx_payment_events_session ON payment_events (provider_session_id)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE IF EXISTS payment_events`);
    await queryRunner.query(`DROP TABLE IF EXISTS payments`);
  }
}
