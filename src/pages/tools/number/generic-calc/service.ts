import nerdamer from 'nerdamer-prime';
import 'nerdamer-prime/Algebra';
import 'nerdamer-prime/Solve';
import 'nerdamer-prime/Calculus';

type VariableValues = { [name: string]: number };

function substitute(
  expression: nerdamer.NerdamerExpression,
  values: VariableValues
): nerdamer.NerdamerExpression {
  return Object.entries(values).reduce(
    (result, [name, value]) => result.sub(name, value.toString()),
    expression
  );
}

/**
 * nerdamer types `solveFor` as always returning an array, but at runtime some
 * equations give back a single expression. Returns the first solution either
 * way, or null when there is none.
 */
function firstSolution(
  expression: nerdamer.NerdamerExpression,
  variable: string
): nerdamer.NerdamerExpression | null {
  // Attached at runtime by the 'nerdamer-prime/Solve' add-on imported above,
  // so nerdamer-prime >= 1.3 types it as optional.
  if (expression.solveFor === undefined) {
    throw new Error('nerdamer Solve add-on is not loaded');
  }
  const solutions = expression.solveFor(variable) as
    nerdamer.NerdamerExpression | nerdamer.NerdamerExpression[];
  if ('toDecimal' in solutions) return solutions;
  return solutions[0] ?? null;
}

/**
 * Solves `equation` for `variable` after filling in the other variables.
 * Returns the first solution, or null when the equation has none.
 */
export function solveEquationFor(
  equation: string,
  variable: string,
  values: VariableValues
): number | null {
  const solution = firstSolution(
    substitute(nerdamer(equation), values),
    variable
  );
  return solution && Number.parseFloat(solution.evaluate().toDecimal());
}

/** Evaluates `formula` with every variable filled in. */
export function evaluateFormula(
  formula: string,
  values: VariableValues
): number {
  return Number.parseFloat(
    substitute(nerdamer(formula), values).evaluate().toDecimal()
  );
}
