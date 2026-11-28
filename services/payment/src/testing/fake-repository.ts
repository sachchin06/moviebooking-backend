import { FindOperator, Repository } from 'typeorm';
import { Payment, PaymentEvent, PaymentStatus } from '@moviebooking/database';
import { duplicateKeyError } from './test-helpers';

type Where<T> = Partial<Record<keyof T, unknown>>;
type Unique<T> = (a: T, b: T) => boolean;

/**
 * An in-memory table with the subset of the TypeORM Repository API the payment
 * service uses. Rows are copied in and out, like real database reads, and the unique
 * indexes from the migration are enforced, so duplicate-key paths behave as on SQL Server.
 */
export class FakeRepository<T extends { id: number }> {
  rows: T[] = [];
  private nextId = 1;

  constructor(private readonly uniques: Unique<T>[] = []) {}

  create(values: Partial<T>): T {
    return { ...values } as T;
  }

  async save(values: T): Promise<T> {
    const now = new Date();
    const row = {
      ...values,
      id: values.id ?? this.nextId++,
      createdAt: (values as { createdAt?: Date }).createdAt ?? now,
      updatedAt: now,
    } as T;
    this.assertUnique(row);
    this.rows = [...this.rows.filter((r) => r.id !== row.id), row];
    return { ...row };
  }

  async findOne(options: { where: Where<T> }): Promise<T | null> {
    const row = this.rows.find(matches(options.where));
    return row ? { ...row } : null;
  }

  async findOneOrFail(options: { where: Where<T> }): Promise<T> {
    const row = await this.findOne(options);
    if (!row) throw new Error('EntityNotFoundError');
    return row;
  }

  async update(where: Where<T>, patch: Partial<T>) {
    const targets = this.rows.filter(matches(where));
    for (const target of targets) {
      this.assertUnique({ ...target, ...patch });
    }
    this.rows = this.rows.map((row) =>
      targets.includes(row) ? { ...row, ...patch, updatedAt: new Date() } : row,
    );
    return { affected: targets.length };
  }

  /** The rows as plain copies, for assertions. */
  snapshot(): T[] {
    return this.rows.map((row) => ({ ...row }));
  }

  asRepository(): Repository<T> {
    return this as unknown as Repository<T>;
  }

  private assertUnique(candidate: T): void {
    const clash = this.rows.some(
      (row) =>
        row.id !== candidate.id &&
        this.uniques.some((unique) => unique(row, candidate)),
    );
    if (clash) throw duplicateKeyError();
  }
}

function matches<T>(where: Where<T>) {
  return (row: T) =>
    Object.entries(where).every(([key, expected]) => {
      const actual = (row as Record<string, unknown>)[key];
      if (expected instanceof FindOperator) {
        if (expected.type !== 'not') {
          throw new Error(`FakeRepository does not support ${expected.type}`);
        }
        return actual !== expected.value;
      }
      return actual === expected;
    });
}

/** payments, with the unique indexes from the M7 migration. */
export function fakePayments(): FakeRepository<Payment> {
  return new FakeRepository<Payment>([
    // idx_payments_session
    (a, b) => a.providerSessionId === b.providerSessionId,
    // idx_payments_open_per_booking
    (a, b) =>
      a.bookingId === b.bookingId &&
      a.status === PaymentStatus.CREATED &&
      b.status === PaymentStatus.CREATED,
    // idx_payments_one_paid_per_booking
    (a, b) =>
      a.bookingId === b.bookingId &&
      [a, b].every(
        (p) => p.status === PaymentStatus.SUCCEEDED && !p.refundStatus,
      ),
  ]);
}

/** payment_events, with idx_payment_events_provider_event. */
export function fakePaymentEvents(): FakeRepository<PaymentEvent> {
  return new FakeRepository<PaymentEvent>([
    (a, b) => a.provider === b.provider && a.eventId === b.eventId,
  ]);
}
