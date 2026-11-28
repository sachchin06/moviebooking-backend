import { createHmac } from 'crypto';
import { signPayload, verifySignature } from './stripe-signature';
import { thrownAppError } from '../testing/test-helpers';

const SECRET = 'whsec_signature_test';
const NOW = 1_800_000_000;
const BODY = '{"id":"evt_1","type":"checkout.session.completed"}';

const verify = (header: string | undefined, body = BODY, now = NOW) =>
  verifySignature(Buffer.from(body), header, SECRET, 300, now);

describe('Stripe signature scheme', () => {
  it('signs as t=<seconds>,v1=<HMAC-SHA256 of "<t>.<body>">, matching Stripe', () => {
    const expected = createHmac('sha256', SECRET)
      .update(`${NOW}.${BODY}`)
      .digest('hex');
    expect(signPayload(BODY, SECRET, NOW)).toBe(`t=${NOW},v1=${expected}`);
  });

  it('accepts its own signature', () => {
    expect(() => verify(signPayload(BODY, SECRET, NOW))).not.toThrow();
  });

  it('accepts any matching v1 value (secret rotation) and ignores other schemes', () => {
    const good = signPayload(BODY, SECRET, NOW).split('v1=')[1];
    expect(() =>
      verify(`t=${NOW}, v0=abc, v1=${'0'.repeat(64)}, v1=${good}`),
    ).not.toThrow();
  });

  it('refuses a missing header', () => {
    expect(thrownAppError(() => verify(undefined), 400).message).toBe(
      'Webhook signature missing',
    );
  });

  it.each([
    ['no timestamp', 'v1=abcd'],
    ['no v1 value', `t=${NOW}`],
    ['a non-numeric timestamp', 't=soon,v1=abcd'],
    ['an empty header value', ','],
  ])('refuses a malformed header: %s', (_label, header) => {
    expect(thrownAppError(() => verify(header), 400).message).toBe(
      'Webhook signature malformed',
    );
  });

  it('refuses a signature older than the tolerance, and one from the future', () => {
    const header = signPayload(BODY, SECRET, NOW);
    expect(
      thrownAppError(() => verify(header, BODY, NOW + 301), 400).message,
    ).toBe('Webhook signature timestamp outside the tolerance');
    expect(() => verify(header, BODY, NOW - 301)).toThrow();
    expect(() => verify(header, BODY, NOW + 300)).not.toThrow();
  });

  it('refuses a changed body', () => {
    const header = signPayload(BODY, SECRET, NOW);
    expect(
      thrownAppError(() => verify(header, BODY.replace('evt_1', 'evt_2')), 400)
        .message,
    ).toBe('Webhook signature does not match');
  });

  it('refuses a signature made with another secret, or of the wrong length', () => {
    expect(() => verify(signPayload(BODY, 'whsec_other', NOW))).toThrow(
      'Webhook signature does not match',
    );
    expect(() => verify(`t=${NOW},v1=abcd`)).toThrow(
      'Webhook signature does not match',
    );
    expect(() => verify(`t=${NOW},v1=not-hex`)).toThrow(
      'Webhook signature does not match',
    );
  });

  it('uses the current time by default', () => {
    const header = signPayload(BODY, SECRET);
    expect(() =>
      verifySignature(Buffer.from(BODY), header, SECRET, 300),
    ).not.toThrow();
  });
});
