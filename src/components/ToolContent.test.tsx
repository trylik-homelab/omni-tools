import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CustomSnackBarContext } from '../contexts/CustomSnackBarContext';
import ToolContent from './ToolContent';

vi.mock('@components/ToolInputAndResult', () => ({ default: () => null }));
vi.mock('@components/options/ToolOptions', () => ({ default: () => null }));

const showSnackBar = vi.fn();
const context = { showSnackBar };

const tool = (
  compute: (values: object, input: string) => void,
  input = 'a'
) => (
  <CustomSnackBarContext.Provider value={context}>
    <ToolContent
      title="Tool"
      initialValues={{}}
      getGroups={null}
      compute={compute}
      input={input}
    />
  </CustomSnackBarContext.Provider>
);

describe('ToolContent error messages', () => {
  beforeEach(() => showSnackBar.mockClear());

  it('shows an error thrown by a synchronous tool', async () => {
    const compute = () => {
      throw new Error('sync failure');
    };
    await act(async () => void render(tool(compute)));
    expect(showSnackBar).toHaveBeenCalledExactlyOnceWith(
      'sync failure',
      'error'
    );
  });

  it('shows an error from an asynchronous tool', async () => {
    const compute = async () => {
      await Promise.resolve();
      throw new Error('async failure');
    };
    await act(async () => void render(tool(compute)));
    expect(showSnackBar).toHaveBeenCalledExactlyOnceWith(
      'async failure',
      'error'
    );
  });

  it('ignores a failure from input that has since been replaced', async () => {
    let failFirst: (error: Error) => void = () => {};
    const compute = (_values: object, input: string) =>
      input === 'old'
        ? new Promise<void>((_resolve, reject) => (failFirst = reject))
        : undefined;
    const { rerender } = render(tool(compute, 'old'));
    rerender(tool(compute, 'new'));
    await act(async () => failFirst(new Error('stale failure')));
    expect(showSnackBar).not.toHaveBeenCalled();
  });
});
