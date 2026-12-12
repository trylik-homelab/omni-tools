import { expect, it } from 'vitest';
import { formatDecimal } from './NumericInputWithUnit';

it.each([
  [5, '5.0'],
  [100, '100.0'],
  [1.5, '1.5'],
  [1.234567891, '1.234567891'],
  [0.000000001, '0.000000001'],
  [-2.25, '-2.25'],
  [1e30, '1e+30'],
  [Number.NaN, 'NaN']
])('formats %s as %s', (value, expected) => {
  expect(formatDecimal(value)).toBe(expected);
});
