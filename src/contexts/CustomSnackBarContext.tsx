import { createContext, FC, ReactNode, useCallback, useMemo } from 'react';
import { Zoom } from '@mui/material';
import { useSnackbar } from 'notistack';

type CustomSnackBarContext = {
  showSnackBar: (message: string, type: 'error' | 'success') => void;
};

// eslint-disable-next-line @typescript-eslint/no-redeclare
export const CustomSnackBarContext = createContext<CustomSnackBarContext>(
  {} as CustomSnackBarContext
);

interface Props {
  children: ReactNode;
}

export const CustomSnackBarProvider: FC<Props> = ({ children }) => {
  const { enqueueSnackbar } = useSnackbar();
  // Stable, because ToolContent recomputes the tool whenever this changes.
  const showSnackBar = useCallback(
    (message: string, type: 'error' | 'success') => {
      enqueueSnackbar(message, {
        variant: type,
        anchorOrigin: {
          vertical: 'top',
          horizontal: 'right'
        },
        TransitionComponent: Zoom
      });
    },
    [enqueueSnackbar]
  );
  const value = useMemo(() => ({ showSnackBar }), [showSnackBar]);
  return (
    <CustomSnackBarContext.Provider value={value}>
      {children}
    </CustomSnackBarContext.Provider>
  );
};
