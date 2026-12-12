import { createWorker, type Page } from 'tesseract.js';
import { InitialValuesType } from './types';

/** Paragraphs as Tesseract found them, separated by a blank line. */
export const joinParagraphs = ({
  blocks,
  text
}: Pick<Page, 'blocks' | 'text'>): string => {
  const paragraphs = (blocks ?? [])
    .flatMap((block) => block.paragraphs)
    .map((paragraph) => paragraph.text.trim())
    .filter(Boolean);
  return paragraphs.length > 0 ? paragraphs.join('\n\n') : text;
};

/** Every recognized line, without the blank lines between paragraphs. */
export const joinLines = (text: string): string =>
  text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .join('\n');

export const extractTextFromImage = async (
  file: File,
  options: InitialValuesType
): Promise<string> => {
  try {
    const { language, detectParagraphs } = options;

    // Create a Tesseract worker
    const worker = await createWorker(language);

    // Convert file to URL
    const imageUrl = URL.createObjectURL(file);

    // Recognize text
    const { data } = await worker.recognize(
      imageUrl,
      {},
      { text: true, blocks: true }
    );

    // Clean up
    URL.revokeObjectURL(imageUrl);
    await worker.terminate();

    return detectParagraphs ? joinParagraphs(data) : joinLines(data.text);
  } catch (error) {
    console.error('Error extracting text from image:', error);
    throw new Error(
      'Failed to extract text from image. Please try again with a clearer image.'
    );
  }
};

// Helper function to get available languages
export const getAvailableLanguages = (): { value: string; label: string }[] => {
  return [
    { value: 'eng', label: 'English' },
    { value: 'fra', label: 'French' },
    { value: 'deu', label: 'German' },
    { value: 'spa', label: 'Spanish' },
    { value: 'ita', label: 'Italian' },
    { value: 'por', label: 'Portuguese' },
    { value: 'rus', label: 'Russian' },
    { value: 'jpn', label: 'Japanese' },
    { value: 'chi_sim', label: 'Chinese (Simplified)' },
    { value: 'chi_tra', label: 'Chinese (Traditional)' },
    { value: 'kor', label: 'Korean' },
    { value: 'ara', label: 'Arabic' }
  ];
};
