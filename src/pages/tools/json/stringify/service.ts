import JSON5 from 'json5';

export const stringifyJson = (
  input: string,
  indentationType: 'tab' | 'space',
  spacesCount: number,
  escapeHtml: boolean
): string => {
  let parsedInput;
  try {
    // JSON5 reads JavaScript literals (unquoted keys, single quotes, comments,
    // trailing commas) as data only: it never runs the input as code.
    parsedInput = JSON5.parse(input);
  } catch (e) {
    throw new Error('Invalid JavaScript object/array');
  }

  const indent = indentationType === 'tab' ? '\t' : ' '.repeat(spacesCount);
  let result = JSON.stringify(parsedInput, null, indent);

  if (escapeHtml) {
    result = result
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  return result;
};
