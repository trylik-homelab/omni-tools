import {
  Autocomplete,
  Box,
  MenuItem,
  Radio,
  Select,
  Stack,
  TextField,
  useTheme
} from '@mui/material';
import React, { useContext, useState } from 'react';
import ToolContent from '@components/ToolContent';
import { ToolComponentProps } from '@tools/defineTool';
import NumericInputWithUnit from '@components/input/NumericInputWithUnit';
import { UpdateField } from '@components/options/ToolOptions';
import { InitialValuesType } from './types';
import type { AlternativeVarInfo, GenericCalcType } from './data/types';
import { dataTableLookup } from 'datatables';

import Qty from 'js-quantities';
import { CustomSnackBarContext } from 'contexts/CustomSnackBarContext';
import Typography from '@mui/material/Typography';
import Grid from '@mui/material/Grid';
import useMediaQuery from '@mui/material/useMediaQuery';
import { useTranslation } from 'react-i18next';
import { compareCodeUnits } from '@utils/string';
import { validNamespaces } from '../../../../i18n';
import { evaluateFormula, solveEquationFor } from './service';

function getVariableValues(vars: InitialValuesType['vars']): {
  [name: string]: number;
} {
  return Object.fromEntries(
    Object.entries(vars).map(([name, { value }]) => [name, value])
  );
}

export default async function makeTool(
  calcData: GenericCalcType
): Promise<React.JSXElementConstructor<ToolComponentProps>> {
  const initialValues: InitialValuesType = {
    outputVariable: '',
    vars: {},
    presets: {}
  };

  return function GenericCalc({ title }: ToolComponentProps) {
    const { showSnackBar } = useContext(CustomSnackBarContext);
    const { t } = useTranslation(validNamespaces);
    const theme = useTheme();
    const lessThanSmall = useMediaQuery(theme.breakpoints.down('sm'));

    // For UX purposes we need to track what vars are
    const [valsBoundToPreset, setValsBoundToPreset] = useState<{
      [key: string]: string;
    }>({});

    const [extraOutputs, setExtraOutputs] = useState<{
      [key: string]: number;
    }>({});

    const updateVarField = (
      name: string,
      value: number,
      unit: string,
      values: InitialValuesType,
      updateFieldFunc: UpdateField<InitialValuesType>
    ) => {
      // Make copy
      const newVars = { ...values.vars };
      newVars[name] = {
        value,
        unit: unit
      };
      updateFieldFunc('vars', newVars);
    };

    const handleSelectedTargetChange = (
      varName: string,
      updateFieldFunc: UpdateField<InitialValuesType>
    ) => {
      updateFieldFunc('outputVariable', varName);
    };

    const handleSelectedPresetChange = (
      selection: string,
      preset: string,
      currentValues: InitialValuesType,
      updateFieldFunc: UpdateField<InitialValuesType>
    ) => {
      const newPresets = { ...currentValues.presets };
      newPresets[selection] = preset;
      updateFieldFunc('presets', newPresets);

      // Clear old selection using setState callback pattern
      setValsBoundToPreset((prevState) => {
        const newState = { ...prevState };
        // Remove all keys bound to this selection
        Object.keys(newState).forEach((key) => {
          if (newState[key] === selection) {
            delete newState[key];
          }
        });
        return newState;
      });

      const selectionData = calcData.presets?.find(
        (sel) => sel.title === selection
      );

      if (preset && preset != '<custom>') {
        if (selectionData) {
          // Create an object with the new bindings
          const newBindings: { [key: string]: string } = {};

          for (const key in selectionData.bind) {
            // Add to newBindings for later state update
            newBindings[key] = selection;

            if (currentValues.outputVariable === key) {
              handleSelectedTargetChange('', updateFieldFunc);
            }

            updateVarField(
              key,

              dataTableLookup(selectionData.source, preset)[
                selectionData.bind[key]
              ],

              selectionData.source.columns[selectionData.bind[key]]?.unit || '',
              currentValues,
              updateFieldFunc
            );
          }

          // Update state with new bindings
          setValsBoundToPreset((prevState) => ({
            ...prevState,
            ...newBindings
          }));
        } else {
          throw new Error(
            `Preset "${preset}" is not valid for selection "${selection}"`
          );
        }
      }
    };

    calcData.variables.forEach((variable) => {
      if (variable.solvable === undefined) {
        variable.solvable = true;
      }
      if (variable.default === undefined) {
        initialValues.vars[variable.name] = {
          value: Number.NaN,
          unit: variable.unit
        };
        initialValues.outputVariable = variable.name;
      } else {
        initialValues.vars[variable.name] = {
          value: variable.default || 0,
          unit: variable.unit
        };
      }
    });

    calcData.presets?.forEach((selection) => {
      initialValues.presets[selection.title] = selection.default;
      if (selection.default == '<custom>') return;
      for (const key in selection.bind) {
        initialValues.vars[key] = {
          value: dataTableLookup(selection.source, selection.default)[
            selection.bind[key]
          ],

          unit: selection.source.columns[selection.bind[key]]?.unit || ''
        };
        // We'll set this in useEffect instead of directly modifying state
      }
    });

    function getAlternate(
      alternateInfo: AlternativeVarInfo,
      mainInfo: GenericCalcType['variables'][number],
      mainValue: {
        value: number;
        unit: string;
      }
    ) {
      if (Number.isNaN(Number(mainValue.value))) return Number.NaN;
      const canonicalValue = Qty(mainValue.value, mainValue.unit).to(
        mainInfo.unit
      ).scalar;

      return (
        solveEquationFor(alternateInfo.formula, 'x', {
          v: canonicalValue
        }) ?? Number.NaN
      );
    }

    function getMainFromAlternate(
      alternateInfo: AlternativeVarInfo,
      mainInfo: GenericCalcType['variables'][number],
      alternateValue: {
        value: number;
        unit: string;
      }
    ) {
      if (Number.isNaN(Number(alternateValue.value))) return Number.NaN;
      const canonicalValue = Qty(alternateValue.value, alternateValue.unit).to(
        alternateInfo.unit
      ).scalar;

      return (
        solveEquationFor(alternateInfo.formula, 'v', {
          x: canonicalValue
        }) ?? Number.NaN
      );
    }

    return (
      <ToolContent
        title={title}
        inputComponent={null}
        initialValues={initialValues}
        toolInfo={{
          title: t(calcData.i18n.name),
          description: calcData.i18n.longDescription
            ? t(calcData.i18n.longDescription)
            : undefined
        }}
        verticalGroups
        // @ts-ignore
        getGroups={({ values, updateField }) => [
          ...(calcData.presets?.length
            ? [
                {
                  title: 'Presets',
                  component: (
                    <Grid
                      container
                      spacing={2}
                      sx={{
                        width: '100%',
                        maxWidth: 500
                      }}
                    >
                      {calcData.presets?.map((preset) => (
                        <Grid key={preset.title} size={12}>
                          <Stack
                            direction={{ xs: 'column', md: 'row' }}
                            spacing={2}
                            sx={{
                              alignItems: 'center',
                              justifyContent: 'space-between'
                            }}
                          >
                            <Typography>{preset.title}</Typography>
                            <Autocomplete
                              disablePortal
                              id="combo-box-demo"
                              value={values.presets[preset.title]}
                              options={[
                                '<custom>',
                                ...Object.keys(preset.source.data).sort(
                                  compareCodeUnits
                                )
                              ]}
                              sx={{ width: '80%' }}
                              onChange={(event, newValue) => {
                                handleSelectedPresetChange(
                                  preset.title,
                                  newValue || '',
                                  values,
                                  updateField
                                );
                              }}
                              renderInput={(params) => (
                                <TextField {...params} label="Preset" />
                              )}
                            />
                          </Stack>
                        </Grid>
                      ))}
                    </Grid>
                  )
                }
              ]
            : []),
          {
            title: 'Variables',
            component: (
              <Box>
                {lessThanSmall ? (
                  <Stack
                    direction={'column'}
                    spacing={2}
                    sx={{
                      alignItems: 'center',
                      justifyContent: 'space-between'
                    }}
                  >
                    <Typography>Solve for</Typography>
                    <Select
                      sx={{ width: '80%' }}
                      fullWidth
                      value={values.outputVariable}
                      onChange={(event) =>
                        handleSelectedTargetChange(
                          event.target.value,
                          updateField
                        )
                      }
                    >
                      {calcData.variables.map((variable) => (
                        <MenuItem
                          disabled={
                            valsBoundToPreset[variable.name] !== undefined ||
                            variable.solvable === false
                          }
                          key={variable.name}
                          value={variable.name}
                        >
                          {variable.title}
                        </MenuItem>
                      ))}
                    </Select>
                  </Stack>
                ) : (
                  <Grid
                    container
                    spacing={2}
                    sx={{
                      width: '100%',
                      mb: 2
                    }}
                  >
                    <Grid size={10}></Grid>
                    <Grid size={2}>
                      <Typography
                        align="center"
                        sx={{
                          fontWeight: 'bold'
                        }}
                      >
                        Solve For
                      </Typography>
                    </Grid>
                  </Grid>
                )}
                {calcData.variables.map((variable) => (
                  <Box
                    key={variable.name}
                    sx={{
                      my: 3,
                      p: 1,
                      borderRadius: 1
                    }}
                  >
                    <Grid
                      container
                      spacing={2}
                      sx={{
                        width: '100%',
                        alignItems: 'center'
                      }}
                    >
                      <Grid size={lessThanSmall ? 12 : 10}>
                        <Box>
                          <Stack spacing={2}>
                            <Stack
                              direction={{ xs: 'column', md: 'row' }}
                              spacing={2}
                              sx={{
                                alignItems: 'center'
                              }}
                            >
                              <Typography sx={{ minWidth: '8%' }}>
                                {variable.title}
                              </Typography>
                              <NumericInputWithUnit
                                defaultPrefix={variable.defaultPrefix}
                                value={values.vars[variable.name]}
                                disabled={
                                  values.outputVariable === variable.name ||
                                  valsBoundToPreset[variable.name] !== undefined
                                }
                                disableChangingUnit={
                                  valsBoundToPreset[variable.name] !== undefined
                                }
                                onOwnChange={(val) =>
                                  updateVarField(
                                    variable.name,
                                    val.value,
                                    val.unit,
                                    values,
                                    updateField
                                  )
                                }
                              />
                            </Stack>

                            {variable.alternates?.map((alt) => (
                              <Box key={alt.title}>
                                <Stack
                                  direction="row"
                                  spacing={2}
                                  sx={{
                                    alignItems: 'center'
                                  }}
                                >
                                  <Typography sx={{ minWidth: '8%' }}>
                                    {alt.title}
                                  </Typography>
                                  <Box sx={{ flexGrow: 1 }}>
                                    <NumericInputWithUnit
                                      key={alt.title}
                                      defaultPrefix={alt.defaultPrefix || ''}
                                      value={{
                                        value:
                                          getAlternate(
                                            alt,
                                            variable,
                                            values.vars[variable.name]
                                          ) || Number.NaN,
                                        unit: alt.unit || ''
                                      }}
                                      disabled={
                                        values.outputVariable ===
                                          variable.name ||
                                        valsBoundToPreset[variable.name] !==
                                          undefined
                                      }
                                      disableChangingUnit={
                                        valsBoundToPreset[variable.name] !==
                                        undefined
                                      }
                                      onOwnChange={(val) =>
                                        updateVarField(
                                          variable.name,
                                          getMainFromAlternate(
                                            alt,
                                            variable,
                                            val
                                          ),
                                          variable.unit,
                                          values,
                                          updateField
                                        )
                                      }
                                    />
                                  </Box>
                                </Stack>
                              </Box>
                            ))}
                          </Stack>
                        </Box>
                      </Grid>

                      {!lessThanSmall && (
                        <Grid
                          sx={{ display: 'flex', justifyContent: 'center' }}
                          size={2}
                        >
                          <Radio
                            value={variable.name}
                            checked={values.outputVariable === variable.name}
                            disabled={
                              valsBoundToPreset[variable.name] !== undefined ||
                              variable.solvable === false
                            }
                            onClick={() =>
                              handleSelectedTargetChange(
                                variable.name,
                                updateField
                              )
                            }
                          />
                        </Grid>
                      )}
                    </Grid>
                  </Box>
                ))}
              </Box>
            )
          },
          ...(calcData.extraOutputs
            ? [
                {
                  title: 'Extra outputs',
                  component: (
                    <Box>
                      <Grid
                        container
                        spacing={2}
                        sx={{
                          width: '100%'
                        }}
                      >
                        {calcData.extraOutputs?.map((extraOutput) => (
                          <Grid key={extraOutput.title} size={12}>
                            <Stack spacing={1}>
                              <Typography>{extraOutput.title}</Typography>
                              <NumericInputWithUnit
                                disabled={true}
                                defaultPrefix={extraOutput.defaultPrefix}
                                value={{
                                  value: extraOutputs[extraOutput.title],
                                  unit: extraOutput.unit
                                }}
                              />
                            </Stack>
                          </Grid>
                        ))}
                      </Grid>
                    </Box>
                  )
                }
              ]
            : [])
        ]}
        compute={(values) => {
          if (values.outputVariable === '') {
            showSnackBar('Please select a solve for variable', 'error');
            return;
          }
          const { outputVariable } = values;
          const known = getVariableValues(values.vars);
          delete known[outputVariable];
          const equation =
            calcData.variables.find(({ name }) => name === outputVariable)
              ?.formula ?? calcData.formula;
          const solution = solveEquationFor(equation, outputVariable, known);

          if (solution === null) {
            values.vars[outputVariable].value = Number.NaN;
            setExtraOutputs(
              Object.fromEntries(
                (calcData.extraOutputs ?? []).map(({ title }) => [
                  title,
                  Number.NaN
                ])
              )
            );
            throw new Error('No solution found for this input');
          }

          if (values.vars[outputVariable] != undefined) {
            values.vars[outputVariable].value = solution;
          }

          const solved = getVariableValues(values.vars);
          setExtraOutputs(
            Object.fromEntries(
              (calcData.extraOutputs ?? []).map(({ title, formula }) => [
                title,
                evaluateFormula(formula, solved)
              ])
            )
          );
        }}
      />
    );
  };
}
