import { AppException } from '@moviebooking/common';
import { PaymentProvider } from '@moviebooking/database';
import { PaymentConfig } from '../config/payment.config';

export const WEBHOOK_SECRET = 'whsec_unit_test_secret_value';

export const TEST_CONFIG: PaymentConfig = {
  provider: PaymentProvider.MOCK,
  webhookSecret: WEBHOOK_SECRET,
  webhookToleranceSeconds: 300,
  successUrl: 'http://web.test/bookings/{BOOKING_REF}?payment=success',
  cancelUrl: 'http://web.test/bookings/{BOOKING_REF}?payment=cancelled',
  publicUrl: 'http://payments.test',
};

/** Awaits a promise that must reject with an AppException and returns that exception. */
export async function expectAppError(
  promise: Promise<unknown>,
  status: number,
): Promise<AppException> {
  const error = await promise.then(
    () => {
      throw new Error('Expected the call to reject, but it resolved');
    },
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(AppException);
  expect((error as AppException).getStatus()).toBe(status);
  return error as AppException;
}

/** The AppException a synchronous call throws. */
export function thrownAppError(
  fn: () => unknown,
  status: number,
): AppException {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(AppException);
    expect((error as AppException).getStatus()).toBe(status);
    return error as AppException;
  }
  throw new Error('Expected the call to throw');
}

/** A SQL Server unique index violation, as TypeORM reports it. */
export function duplicateKeyError(): Error {
  return Object.assign(new Error('Cannot insert duplicate key row'), {
    name: 'QueryFailedError',
    number: 2601,
  });
}
