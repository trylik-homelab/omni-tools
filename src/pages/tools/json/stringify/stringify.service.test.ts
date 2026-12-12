import { afterEach, describe, expect, it } from 'vitest';
import { stringifyJson } from './service';

const compact = (input: string) => stringifyJson(input, 'space', 0, false);

describe('stringifyJson', () => {
  afterEach(() => {
    delete (globalThis as Record<string, unknown>).__pwned;
  });

  it.each([
    ['unquoted keys', '{ name: "John", age: 30 }', '{"name":"John","age":30}'],
    ['single quotes', "{ 'a': 'b' }", '{"a":"b"}'],
    ['trailing commas', '[1, 2, ]', '[1,2]'],
    ['comments', '{ /* note */ a: 1 // end\n}', '{"a":1}'],
    [
      'mixed array',
      '[1, "x", true, null, { x: 10 }]',
      '[1,"x",true,null,{"x":10}]'
    ],
    ['Polish text', '{ zwierzę: "żółw" }', '{"zwierzę":"żółw"}']
  ])('converts %s', (_name, input, expected) => {
    expect(compact(input)).toBe(expected);
  });

  it.each([
    'globalThis.__pwned = 1',
    '(() => { globalThis.__pwned = 1 })()',
    '{ a: (globalThis.__pwned = 1) }',
    'fetch("https://example.com")'
  ])('rejects code instead of running it: %s', (input) => {
    expect(() => compact(input)).toThrow('Invalid JavaScript object/array');
    expect(globalThis).not.toHaveProperty('__pwned');
  });

  it('indents and escapes HTML', () => {
    expect(stringifyJson(`{ a: "<b>&'" }`, 'tab', 0, true)).toBe(
      '{\n\t&quot;a&quot;: &quot;&lt;b&gt;&amp;&#039;&quot;\n}'
    );
  });
});
