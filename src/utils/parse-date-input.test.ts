import { expect, it } from 'vitest';
import { parseDateInput } from './time';

it.each([
  ['2026-04-11 10:00', '2026-04-11 10:00', null],
  ['  2026-04-11 10:00   +02:00 ', '2026-04-11 10:00', '+02:00'],
  ['2026-04-11T10:30:00Z', '2026-04-11T10:30:00', 'Z'],
  ['April 11, 2026 10:00 -05:00', 'April 11, 2026 10:00', '-05:00'],
  ['+02:00', '+02:00', null],
  ['Z', 'Z', null],
  ['', '', null]
])('parses %j', (input, dateTime, utcOffset) => {
  expect(parseDateInput(input)).toEqual({ dateTime, utcOffset });
});

it('stays fast on long runs of spaces', () => {
  const input = `a${' '.repeat(50_000)}b`;
  const start = performance.now();
  expect(parseDateInput(input).utcOffset).toBeNull();
  expect(performance.now() - start).toBeLessThan(500);
});
