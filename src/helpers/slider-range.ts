import { assertFiniteNumber, assertPositiveFinite } from '#internal/validation.js';

type Decimal = Readonly<{ coefficient: bigint; exponent: number }>;

type StepGrid = Readonly<{
  minimum: bigint;
  maximum: bigint;
  step: bigint;
  input: bigint;
  exponent: number;
}>;

/** Owns the slider's continuous position and its decimal step grid. */
export function createSliderRange(min: number, max: number, step: number) {
  assertFiniteNumber(min, 'Slider minimum');
  assertFiniteNumber(max, 'Slider maximum');
  const span = max - min;
  assertPositiveFinite(span, 'Slider range');
  assertPositiveFinite(step, 'Slider step');

  const minimum = decimal(min);
  const maximum = decimal(max);
  const increment = decimal(step);

  function gridAt(value: number): StepGrid {
    const input = decimal(value);
    const exponent = Math.min(
      minimum.exponent,
      maximum.exponent,
      increment.exponent,
      input.exponent,
    );

    return {
      minimum: unitsAt(minimum, exponent),
      maximum: unitsAt(maximum, exponent),
      step: unitsAt(increment, exponent),
      input: unitsAt(input, exponent),
      exponent,
    };
  }

  function toValue(units: bigint, grid: StepGrid): number {
    if (units <= grid.minimum) {
      return min;
    }

    if (units >= grid.maximum) {
      return max;
    }

    return Number(`${units}e${grid.exponent}`);
  }

  function snap(units: bigint, grid: StepGrid): number {
    const insideRange = units > grid.minimum && units < grid.maximum;

    return toValue(insideRange ? nearestStep(units, grid) : units, grid);
  }

  function moveOneStep(current: number, direction: -1 | 1): number {
    const grid = gridAt(current);
    const nearest = nearestStep(grid.input, grid);
    const nearestValue = toValue(nearest, grid);

    // A stepped decimal may have a different shortest spelling as a Number.
    if (direction * (nearestValue - current) > 0) {
      return nearestValue;
    }

    return toValue(nearest + BigInt(direction) * grid.step, grid);
  }

  function movePage(current: number, direction: -1 | 1): number {
    const grid = gridAt(current);

    return snap(grid.input + BigInt(direction) * 10n * grid.step, grid);
  }

  return {
    validate(value: number): void {
      assertFiniteNumber(value, 'Slider value');

      if (value < min || value > max) {
        throw new RangeError('Slider value must be within its range.');
      }
    },

    fraction(value: number): number {
      return (value - min) / span;
    },

    valueAtFraction(fraction: number): number {
      if (fraction <= 0) {
        return min;
      }

      if (fraction >= 1) {
        return max;
      }

      const grid = gridAt(min + fraction * span);

      return snap(grid.input, grid);
    },

    valueForKey(key: string, value: number): number | undefined {
      if (key === 'Home') {
        return min;
      }

      if (key === 'End') {
        return max;
      }

      const current = Math.max(min, Math.min(max, value));

      if (Number.isNaN(current)) {
        return;
      }

      switch (key) {
        case 'ArrowRight':
        case 'ArrowUp':
          return moveOneStep(current, 1);
        case 'ArrowLeft':
        case 'ArrowDown':
          return moveOneStep(current, -1);
        case 'PageUp':
          return movePage(current, 1);
        case 'PageDown':
          return movePage(current, -1);
        default:
          return undefined;
      }
    },
  };
}

function decimal(value: number): Decimal {
  const [mantissa, exponent = '0'] = String(value).split('e');
  const [whole, fraction = ''] = mantissa!.split('.');

  return {
    coefficient: BigInt(`${whole}${fraction}`),
    exponent: Number(exponent) - fraction.length,
  };
}

function unitsAt(value: Decimal, exponent: number): bigint {
  return value.coefficient * 10n ** BigInt(value.exponent - exponent);
}

function nearestStep(units: bigint, grid: StepGrid): bigint {
  const offset = units - grid.minimum;
  const steps = offset / grid.step;
  const remainder = offset % grid.step;
  const roundedSteps = 2n * remainder >= grid.step ? steps + 1n : steps;

  return grid.minimum + roundedSteps * grid.step;
}
