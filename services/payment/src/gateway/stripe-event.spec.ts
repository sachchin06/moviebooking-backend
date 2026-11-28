import { parseStripeEvent } from './stripe-event';
import { thrownAppError } from '../testing/test-helpers';

const session = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({
    id: 'evt_1',
    type: 'checkout.session.completed',
    data: {
      object: {
        id: 'cs_1',
        object: 'checkout.session',
        payment_status: 'paid',
        ...extra,
      },
    },
  });

describe('parseStripeEvent', () => {
  it('reads the event ID, type, session ID and payment status, keeping the raw body', () => {
    const payload = session();
    expect(parseStripeEvent(payload)).toEqual({
      id: 'evt_1',
      type: 'checkout.session.completed',
      sessionId: 'cs_1',
      paymentStatus: 'paid',
      payload,
    });
  });

  it('leaves the session fields empty when the event is not about a checkout session', () => {
    const event = parseStripeEvent(
      JSON.stringify({
        id: 'evt_2',
        type: 'charge.refunded',
        data: { object: { id: 'ch_1', object: 'charge' } },
      }),
    );
    expect(event.sessionId).toBeNull();
    expect(event.paymentStatus).toBeNull();
  });

  it('leaves the payment status empty when the session has none', () => {
    expect(
      parseStripeEvent(session({ payment_status: undefined })).paymentStatus,
    ).toBeNull();
  });

  it.each([
    ['not JSON', 'not json'],
    ['JSON null', 'null'],
    ['no ID', JSON.stringify({ type: 'x' })],
    ['an empty ID', JSON.stringify({ id: '', type: 'x' })],
    [
      'an ID over 255 characters',
      JSON.stringify({ id: 'e'.repeat(256), type: 'x' }),
    ],
    ['no type', JSON.stringify({ id: 'evt_1' })],
    [
      'a type over 100 characters',
      JSON.stringify({ id: 'evt_1', type: 't'.repeat(101) }),
    ],
  ])('refuses %s with 400', (_label, payload) => {
    expect(thrownAppError(() => parseStripeEvent(payload), 400).message).toBe(
      'Webhook body is not a valid event',
    );
  });
});
