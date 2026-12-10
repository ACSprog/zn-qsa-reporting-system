import { describe, expect, it } from 'vitest';
import { isValidContact } from '../../src/lib/contact';

describe('reporter contact (Open and Confidential reports)', () => {
  it.each(['amos.sikazwe@zambiaairways.co.zm', '0977 123 456', '+260 211 431 511', '4512', 'ext 245', 'x245', '(0211) 431-511'])(
    'accepts %s',
    (v) => expect(isValidContact(v)).toBe(true)
  );

  it.each(['', '   ', 'n/a', 'ask my supervisor', '12', 'amos@', 'amos@zambiaairways', 'call me'])('refuses "%s"', (v) =>
    expect(isValidContact(v)).toBe(false)
  );
});
