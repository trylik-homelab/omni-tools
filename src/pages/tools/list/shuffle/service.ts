import { shuffle } from '@utils/random';
import { userRegExp } from '@utils/regex';
export type SplitOperatorType = 'symbol' | 'regex';

export function shuffleList(
  splitOperatorType: SplitOperatorType,
  input: string,
  splitSeparator: string,
  joinSeparator: string,
  length?: number //  "?" is to handle the case the user let the input blank
): string {
  let array: string[];
  let shuffledArray: string[];
  switch (splitOperatorType) {
    case 'symbol':
      array = input.split(splitSeparator);
      break;
    case 'regex':
      array = input.split(userRegExp(splitSeparator));
      break;
  }
  shuffledArray = shuffle(array);
  if (length !== undefined) {
    if (length <= 0) {
      throw new Error('Length value must be a positive number.');
    }
    return shuffledArray.slice(0, length).join(joinSeparator);
  }
  return shuffledArray.join(joinSeparator);
}
