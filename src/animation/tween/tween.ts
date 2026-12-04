import type { Instance, InstanceProperties } from '#internal/runtime/node/instance.js';
import { getActiveNodeState } from '#internal/runtime/node/registry.js';
import { getPropertiesSnapshot } from '#internal/runtime/systems/properties.js';
import { assertNonNegativeFinite } from '#internal/validation.js';
import {
  createSignalEmitter,
  emitSignalSafely,
  readonlySignal,
  type Signal,
} from '#state/signal.js';

import { prepareAnimationGoal } from '../runtime/goal.js';
import { createAnimationRunner } from '../runtime/runner.js';
import type { AnimationGoal } from '../runtime/types.js';
import {
  assertCompatibleAnimationValues,
  decomposeAnimationValue,
  interpolateAnimationValue,
  type DecomposedAnimationValue,
} from '../runtime/value.js';
import {
  assertEasingDirection,
  assertEasingStyle,
  ease,
  type EasingDirection,
  type EasingStyle,
} from './easing.js';

export type { EasingDirection, EasingStyle } from './easing.js';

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

type ResolvedTweenOptions = Required<TweenOptions>;

/** Current lifecycle state of a tween. */
export type TweenPlaybackState =
  | 'Idle'
  | 'Delayed'
  | 'Playing'
  | 'Paused'
  | 'Completed'
  | 'Cancelled';

/** Animatable property targets for a tween. */
export type TweenGoal<Properties extends InstanceProperties> = AnimationGoal<Properties>;

/** Explicit playback controls for a tween. */
export type Tween = {
  /** Starts, resumes, or restarts playback from current property values. */
  play(): void;
  /** Pauses playback while retaining property ownership. */
  pause(): void;
  /** Stops playback and emits the Cancelled state. */
  cancel(): void;
  /** Permanently releases playback, listeners, and ownership while keeping the instance alive. */
  dispose(): void;
  /** Returns the current playback state. */
  playbackState(): TweenPlaybackState;
  /** Emits when playback completes or is cancelled. */
  readonly completed: Signal<[TweenPlaybackState]>;
};

/** Creates a controllable tween that applies interpolated property values. */
export function createTween<Properties extends InstanceProperties>(
  node: Instance<Properties>,
  options: TweenOptions,
  goal: TweenGoal<Properties>,
): Tween {
  getActiveNodeState(node);

  const resolvedOptions = resolveTweenOptions(options);

  const preparedGoal = prepareAnimationGoal(node, goal, 'tween');
  const goalKeys = preparedGoal.map(({ property }) => property);
  const initialName = getPropertiesSnapshot(node).Name;
  const durationMs = resolvedOptions.Duration * 1000;
  const delayMs = resolvedOptions.Delay * 1000;
  const finalProgress = resolvedOptions.Reverses ? 0 : 1;
  const traversalsPerIteration = resolvedOptions.Reverses ? 2 : 1;

  const maximumTraversals =
    resolvedOptions.RepeatCount === -1
      ? Number.POSITIVE_INFINITY
      : (resolvedOptions.RepeatCount + 1) * traversalsPerIteration;

  const completedEmitter = createSignalEmitter<[TweenPlaybackState]>();
  const completed = readonlySignal(completedEmitter);
  let playbackState: TweenPlaybackState = 'Idle';
  let starting = false;
  let startedAtMs = 0;
  let elapsedBeforePauseMs = 0;
  let startValues = new Map<keyof Properties, DecomposedAnimationValue>();
  const animationPatch: Partial<Properties> = {};

  const runner = createAnimationRunner(node, {
    frame: step,
    cancelPropertyFromConflict: () => finish('Cancelled'),

    onDestroy: () => {
      try {
        if (
          playbackState === 'Playing' ||
          playbackState === 'Delayed' ||
          playbackState === 'Paused'
        ) {
          finish('Cancelled');
        }
      } finally {
        completedEmitter.clear();
      }
    },
  });

  function play(): void {
    assertUsable();

    if (starting || playbackState === 'Playing' || playbackState === 'Delayed') {
      return;
    }

    starting = true;

    try {
      if (!runner.claim(goalKeys)) {
        return;
      }

      if (playbackState !== 'Paused') {
        // Cancellation listeners may have changed the node during the handoff.
        const latest = getPropertiesSnapshot(node);
        const starts = new Map<keyof Properties, DecomposedAnimationValue>();

        for (const { property, goal } of preparedGoal) {
          const start = decomposeAnimationValue(latest[property], String(property));
          assertCompatibleAnimationValues(start, goal, String(property));
          starts.set(property, start);
        }

        startValues = starts;
        elapsedBeforePauseMs = 0;
      }

      startedAtMs = performance.now() - elapsedBeforePauseMs;
    } catch (error) {
      runner.release(goalKeys);

      throw error;
    } finally {
      starting = false;
    }

    playbackState = elapsedBeforePauseMs < delayMs ? 'Delayed' : 'Playing';

    if (durationMs === 0 && delayMs === 0) {
      complete();

      return;
    }

    runner.schedule();
  }

  function pause(): void {
    assertUsable();

    if (playbackState !== 'Playing' && playbackState !== 'Delayed') {
      return;
    }

    elapsedBeforePauseMs = Math.max(0, performance.now() - startedAtMs);
    runner.cancelFrame();
    playbackState = 'Paused';
  }

  function cancel(): void {
    assertUsable();

    if (
      playbackState === 'Idle' ||
      playbackState === 'Completed' ||
      playbackState === 'Cancelled'
    ) {
      return;
    }

    finish('Cancelled');
  }

  function step(timestamp: number): void {
    if (playbackState !== 'Playing' && playbackState !== 'Delayed') {
      return;
    }

    const elapsedMs = Math.max(0, timestamp - startedAtMs);
    elapsedBeforePauseMs = elapsedMs;

    if (elapsedMs < delayMs) {
      playbackState = 'Delayed';

      return;
    }

    playbackState = 'Playing';

    const activeElapsedMs = elapsedMs - delayMs;

    if (durationMs === 0) {
      complete();

      return;
    }

    const traversalIndex = Math.floor(activeElapsedMs / durationMs);

    if (traversalIndex >= maximumTraversals) {
      complete();

      return;
    }

    const traversalProgress = (activeElapsedMs % durationMs) / durationMs;
    const isReverseTraversal = resolvedOptions.Reverses && traversalIndex % 2 === 1;
    applyProgressOrCancel(isReverseTraversal ? 1 - traversalProgress : traversalProgress);
  }

  function applyProgressOrCancel(progress: number): void {
    try {
      applyProgress(progress);
    } catch (error) {
      finish('Cancelled');

      throw error;
    }
  }

  function applyProgress(progress: number): void {
    if (runner.isDestroyed()) {
      return;
    }

    const easedProgress = ease(
      progress,
      resolvedOptions.EasingStyle,
      resolvedOptions.EasingDirection,
    );

    for (const { property, goal } of preparedGoal) {
      animationPatch[property] = interpolateAnimationValue(
        startValues.get(property)!,
        goal,
        easedProgress,
      ) as Properties[keyof Properties];
    }

    runner.apply(animationPatch);
  }

  function complete(): void {
    const completingValues = startValues;
    applyProgressOrCancel(finalProgress);

    if (startValues === completingValues) {
      finish('Completed');
    }
  }

  function finish(nextState: 'Completed' | 'Cancelled'): void {
    if (playbackState === 'Completed' || playbackState === 'Cancelled') {
      return;
    }

    runner.cancelFrame();
    runner.release(goalKeys);
    playbackState = nextState;
    emitSignalSafely(completedEmitter, nextState);
  }

  function assertUsable(): void {
    runner.assertUsable(`${initialName} has been destroyed or the tween has been disposed.`);
  }

  return Object.freeze({
    play,
    pause,
    cancel,
    dispose: runner.dispose,
    playbackState: () => playbackState,
    completed,
  });
}

function resolveTweenOptions(options: TweenOptions): ResolvedTweenOptions {
  const resolved: ResolvedTweenOptions = {
    Duration: options.Duration,
    EasingStyle: options.EasingStyle ?? 'Quad',
    EasingDirection: options.EasingDirection ?? 'Out',
    RepeatCount: options.RepeatCount ?? 0,
    Reverses: options.Reverses ?? false,
    Delay: options.Delay ?? 0,
  };

  assertNonNegativeFinite(resolved.Duration, 'Tween duration');
  assertNonNegativeFinite(resolved.Delay, 'Tween delay');

  if (!Number.isInteger(resolved.RepeatCount) || resolved.RepeatCount < -1) {
    throw new TypeError('Tween repeat count must be -1 or a non-negative integer.');
  }

  assertEasingStyle(resolved.EasingStyle);
  assertEasingDirection(resolved.EasingDirection);

  if (typeof resolved.Reverses !== 'boolean') {
    throw new TypeError('Tween reverses must be a boolean.');
  }

  return resolved;
}
