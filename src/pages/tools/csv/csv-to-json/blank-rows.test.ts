import { describe, expect, it } from 'vitest';
import { convertCsvToJson } from './service';
import { isBlankRow } from '@utils/csv';

describe('isBlankRow', () => {
  it.each([',', ';', '\t', '^', ']', '\\', '|'])(
    'delimiter %j',
    (delimiter) => {
      expect(isBlankRow(`${delimiter} ${delimiter}`, delimiter)).toBe(true);
      expect(isBlankRow(`a${delimiter}`, delimiter)).toBe(false);
    }
  );

  it('keeps rows when the delimiter is a regex metacharacter', () => {
    const json = convertCsvToJson('a^b\n1^2\n^\n3^4', { delimiter: '^' });
    expect(JSON.parse(json)).toEqual([
      { a: 1, b: 2 },
      { a: 3, b: 4 }
    ]);
  });
});
