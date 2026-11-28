import { isDuplicateKeyError } from './duplicate-key';

describe('isDuplicateKeyError', () => {
  it.each([2601, 2627])('recognises SQL Server error %i on the error', (n) => {
    expect(isDuplicateKeyError({ number: n })).toBe(true);
  });

  it('recognises the error number on driverError', () => {
    expect(isDuplicateKeyError({ driverError: { number: 2601 } })).toBe(true);
  });

  it.each([
    ['another SQL error', { number: 547 }],
    ['a plain Error', new Error('boom')],
    ['null', null],
    ['undefined', undefined],
    ['a string number', { number: '2601' }],
  ])('returns false for %s', (_label, error) => {
    expect(isDuplicateKeyError(error)).toBe(false);
  });
});
