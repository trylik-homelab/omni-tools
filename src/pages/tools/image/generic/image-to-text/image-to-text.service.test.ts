import { describe, expect, it } from 'vitest';
import type { Block } from 'tesseract.js';
import { joinLines, joinParagraphs } from './service';

const block = (...texts: string[]) =>
  ({ paragraphs: texts.map((text) => ({ text })) }) as Block;

const text = 'First line\nsecond line\n\nNext paragraph\n';

describe('image to text: Detect Paragraphs', () => {
  it('on: separates the recognized paragraphs with a blank line', () => {
    const blocks = [
      block('First line\nsecond line\n'),
      block('Next paragraph\n')
    ];
    expect(joinParagraphs({ blocks, text })).toBe(
      'First line\nsecond line\n\nNext paragraph'
    );
  });

  it('off: keeps the lines but drops the paragraph breaks', () => {
    expect(joinLines(text)).toBe('First line\nsecond line\nNext paragraph');
  });

  it('falls back to the plain text when no blocks are reported', () => {
    expect(joinParagraphs({ blocks: null, text })).toBe(text);
  });
});
