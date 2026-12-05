import { assertNonNegativeFinite } from '#internal/validation.js';

import {
  assertEasingDirection,
  assertEasingStyle,
  ease,
  type EasingDirection,
  type EasingStyle,
} from './easing.js';

/** Timing and playback settings for a tween. */
export type TweenOptions = Readonly<{
  /** Duration of one traversal in seconds. */
  Duration: number;
  /** Curve used to transform progress. */
  EasingStyle?: EasingStyle;
  /** Portion of the easing curve to apply. */
  EasingDirection?: EasingDirection;
  /** Additional playthroughs, or -1 to repeat forever. */
  RepeatCount?: number;
  /** Whether each playthrough returns to its starting values. */
  Reverses?: boolean;
  /** Delay before playback begins, in seconds. */
  Delay?: number;
}>;

type TweenTimeline = Readonly<{
  delayMs: number;
  instant: boolean;
  finalProgress: number;
  sample(elapsedMs: number): number | 'Delayed' | 'Completed';
  easeProgress(progress: number): number;
}>;

/** Resolves timing once and samples progress independently of playback and property writes. */
export function createTweenTimeline(options: TweenOptions): TweenTimeline {
  const duration = options.Duration;
  const delay = options.Delay ?? 0;
  const repeatCount = options.RepeatCount ?? 0;
  const reverses = options.Reverses ?? false;
  const style = options.EasingStyle ?? 'Quad';
  const direction = options.EasingDirection ?? 'Out';

  assertNonNegativeFinite(duration, 'Tween duration');
  assertNonNegativeFinite(delay, 'Tween delay');

  if (!Number.isInteger(repeatCount) || repeatCount < -1) {
    throw new TypeError('Tween repeat count must be -1 or a non-negative integer.');
  }

  assertEasingStyle(style);
  assertEasingDirection(direction);

  if (typeof reverses !== 'boolean') {
    throw new TypeError('Tween reverses must be a boolean.');
  }

  const durationMs = duration * 1000;
  const delayMs = delay * 1000;
  const totalDurationMs =
    repeatCount === -1 ? Infinity : durationMs * (repeatCount + 1) * (reverses ? 2 : 1);

  return {
    delayMs,
    instant: durationMs === 0 && delayMs === 0,
    finalProgress: reverses ? 0 : 1,
    easeProgress: (progress) => ease(progress, style, direction),

    sample: (elapsedMs) => {
      if (elapsedMs < delayMs) {
        return 'Delayed';
      }

      const activeMs = elapsedMs - delayMs;

      if (durationMs === 0 || activeMs >= totalDurationMs) {
        return 'Completed';
      }

      // Sample within the cycle so a large traversal count cannot overflow or lose parity.
      const progress = (activeMs % durationMs) / durationMs;
      const returning = reverses && activeMs % (2 * durationMs) >= durationMs;

      return returning ? 1 - progress : progress;
    },
  };
}
