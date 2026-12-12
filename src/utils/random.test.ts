import { afterEach, describe, expect, it, vi } from 'vitest';
import { randomFloat, randomInt, shuffle } from './random';

const stubDraws = (...draws: number[]) =>
  vi.spyOn(crypto, 'getRandomValues').mockImplementation((array) => {
    const target = array as Uint32Array;
    for (let i = 0; i < target.length; i++) target[i] = draws.shift()!;
    return array;
  });

describe('random', () => {
  afterEach(() => vi.restoreAllMocks());

  it('covers the whole range and nothing outside it', () => {
    const seen = new Set(Array.from({ length: 500 }, () => randomInt(5)));
    expect([...seen].sort()).toEqual([0, 1, 2, 3, 4]);
  });

  it('redraws values that would bias the result', () => {
    // 2^32 - 1 is in the incomplete last block of 10, so it must be skipped.
    const draw = stubDraws(2 ** 32 - 1, 7);
    expect(randomInt(10)).toBe(7);
    expect(draw).toHaveBeenCalledTimes(2);
  });

  it.each([0, -1, 1.5, Number.NaN, 2 ** 32 + 1])('rejects a range of %s', (n) =>
    expect(() => randomInt(n)).toThrow(RangeError)
  );

  it('keeps floats in [0, 1) at both extremes', () => {
    stubDraws(0, 0, 2 ** 32 - 1, 2 ** 32 - 1);
    expect(randomFloat()).toBe(0);
    expect(randomFloat()).toBeLessThan(1);
  });

  it('shuffles a copy without losing items', () => {
    const items = [1, 2, 3, 4, 5];
    expect(shuffle(items).sort()).toEqual(items);
    expect(items).toEqual([1, 2, 3, 4, 5]);
  });
});
