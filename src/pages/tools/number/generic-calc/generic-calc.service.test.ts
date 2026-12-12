import { describe, expect, it } from 'vitest';
import { evaluateFormula, solveEquationFor } from './service';

describe('generic-calc solver', () => {
  it.each([
    ['V', { I: 2, R: 5 }, 10],
    ['I', { V: 12, R: 4 }, 3],
    ['R', { V: 5, I: 1 }, 5]
  ])("solves Ohm's law for %s", (variable, values, expected) => {
    expect(solveEquationFor('V = I * R', variable, values)).toBeCloseTo(
      expected
    );
  });

  it('solves a symbolic rearrangement', () => {
    expect(
      solveEquationFor('r = sqrt(A/pi) / 2', 'r', { A: 4 * Math.PI })
    ).toBeCloseTo(1);
  });

  it('returns one root when there are several', () => {
    const root = solveEquationFor('x**2 = y', 'x', { y: 9 });
    expect(Math.abs(root!)).toBeCloseTo(3);
  });

  it('returns null when nothing solves the equation', () => {
    expect(solveEquationFor('sqrt(x) = y', 'x', { y: -2 })).toBeNull();
  });

  it('evaluates extra outputs', () => {
    expect(evaluateFormula('I**2 * R', { I: 3, R: 2 })).toBe(18);
  });
});
