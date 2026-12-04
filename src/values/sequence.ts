import { snapshotPropertyValue } from '#internal/snapshot.js';
import { assertFiniteNumber } from '#internal/validation.js';

import { assertColor3, type Color3 } from './color3.js';

type SequenceKeypoint<Value> = Readonly<{
  Time: number;
  Value: Value;
}>;

/** A color at a normalized point in a ColorSequence. */
export type ColorSequenceKeypoint = SequenceKeypoint<Color3>;

/** An immutable color gradient from time 0 to 1. */
export type ColorSequence = readonly ColorSequenceKeypoint[];

/** A number at a normalized point in a NumberSequence. */
export type NumberSequenceKeypoint = SequenceKeypoint<number>;

/** An immutable numeric gradient from time 0 to 1. */
export type NumberSequence = readonly NumberSequenceKeypoint[];

/** Creates a color sequence from evenly spaced colors or explicit keypoints. */
export function colorSequence(
  first: Color3 | ColorSequenceKeypoint,
  second: Color3 | ColorSequenceKeypoint,
  ...remaining: readonly (Color3 | ColorSequenceKeypoint)[]
): ColorSequence {
  const keypoints = createSequenceKeypoints<Color3>(
    [first, second, ...remaining],
    (value): value is ColorSequenceKeypoint => isRecord(value) && 'Time' in value,
    'ColorSequence cannot mix colors and keypoints.',
  );

  assertColorSequence(keypoints);

  return keypoints;
}

/** Creates a number sequence from evenly spaced values or explicit keypoints. */
export function numberSequence(
  first: number | NumberSequenceKeypoint,
  second: number | NumberSequenceKeypoint,
  ...remaining: readonly (number | NumberSequenceKeypoint)[]
): NumberSequence {
  const keypoints = createSequenceKeypoints<number>(
    [first, second, ...remaining],
    (value): value is NumberSequenceKeypoint => typeof value !== 'number',
    'NumberSequence cannot mix numbers and keypoints.',
  );

  assertNumberSequence(keypoints);

  return keypoints;
}

export function assertColorSequence(value: unknown): asserts value is ColorSequence {
  assertSequence(value, 'ColorSequence', (keypoint, index) => {
    assertColor3(keypoint.Value, `ColorSequence[${index}].Value`);
  });
}

export function assertNumberSequence(value: unknown): asserts value is NumberSequence {
  assertSequence(value, 'NumberSequence', (keypoint, index) => {
    assertFiniteNumber(keypoint.Value, `NumberSequence[${index}].Value`);
  });
}

function createSequenceKeypoints<Value>(
  values: readonly [Value | SequenceKeypoint<Value>, ...(Value | SequenceKeypoint<Value>)[]],
  isKeypoint: (value: Value | SequenceKeypoint<Value>) => value is SequenceKeypoint<Value>,
  mixedInputMessage: string,
): readonly SequenceKeypoint<Value>[] {
  const hasExplicitTimes = isKeypoint(values[0]);
  const lastIndex = values.length - 1;

  const keypoints = values.map((value, index) => {
    if (isKeypoint(value)) {
      if (hasExplicitTimes) {
        return value;
      }
    } else if (!hasExplicitTimes) {
      return { Time: index / lastIndex, Value: value };
    }

    throw new TypeError(mixedInputMessage);
  });

  return snapshotPropertyValue(keypoints);
}

function assertSequence(
  value: unknown,
  name: string,
  validateValue: (keypoint: Record<string, unknown>, index: number) => void,
): void {
  if (!Array.isArray(value) || value.length < 2) {
    throw new TypeError(`${name} must contain at least two keypoints.`);
  }

  let firstTime: number | undefined;
  let previousTime = -1;

  for (const [index, keypoint] of value.entries()) {
    if (!isRecord(keypoint)) {
      throw new TypeError(`${name}[${index}] must be a keypoint.`);
    }

    const time = keypoint.Time;
    assertFiniteNumber(time, `${name}[${index}].Time`);

    if (time < 0 || time > 1 || time <= previousTime) {
      throw new RangeError(`${name} times must increase from 0 to 1.`);
    }

    firstTime ??= time;
    previousTime = time;
    validateValue(keypoint, index);
  }

  if (firstTime !== 0 || previousTime !== 1) {
    throw new RangeError(`${name} must begin at 0 and end at 1.`);
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
