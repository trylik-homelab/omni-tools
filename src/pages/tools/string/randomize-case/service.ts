import { randomInt } from '@utils/random';

export function randomizeCase(input: string): string {
  return input
    .split('')
    .map((char) =>
      randomInt(2) === 0 ? char.toLowerCase() : char.toUpperCase()
    )
    .join('');
}
