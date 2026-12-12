const UINT32_RANGE = 2 ** 32;

/**
 * Uniform random integer in [0, maxExclusive), from the Web Crypto generator.
 * Values that would make a plain modulo favour the low end are redrawn, so
 * every result is equally likely (passwords and draws rely on this).
 */
export function randomInt(maxExclusive: number): number {
  if (
    !Number.isInteger(maxExclusive) ||
    maxExclusive <= 0 ||
    maxExclusive > UINT32_RANGE
  ) {
    throw new RangeError('maxExclusive must be an integer from 1 to 2^32');
  }
  const limit = UINT32_RANGE - (UINT32_RANGE % maxExclusive);
  const buffer = new Uint32Array(1);
  do {
    crypto.getRandomValues(buffer);
  } while (buffer[0] >= limit);
  return buffer[0] % maxExclusive;
}

/** Random float in [0, 1) with 53 bits of precision, like Math.random(). */
export function randomFloat(): number {
  const [high, low] = crypto.getRandomValues(new Uint32Array(2));
  return ((high >>> 5) * 2 ** 26 + (low >>> 6)) / 2 ** 53;
}

/** Returns a shuffled copy (Fisher-Yates). */
export function shuffle<T>(items: readonly T[]): T[] {
  const result = items.slice();
  for (let i = result.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}
