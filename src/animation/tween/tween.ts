import type { Instance, InstanceProperties } from '#internal/runtime/node/instance.js';
import { getActiveNodeState } from '#internal/runtime/node/registry.js';
import { getPropertiesSnapshot } from '#internal/runtime/systems/properties.js';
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
import { createTweenTimeline, type TweenOptions } from './timeline.js';

export type { EasingDirection, EasingStyle } from './easing.js';
export type { TweenOptions } from './timeline.js';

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

type TweenTrack<Properties extends InstanceProperties> = Readonly<{
  property: keyof Properties;
  start: DecomposedAnimationValue;
  goal: DecomposedAnimationValue;
}>;

/** Creates a controllable tween that applies interpolated property values. */
export function createTween<Properties extends InstanceProperties>(
  node: Instance<Properties>,
  options: TweenOptions,
  goal: TweenGoal<Properties>,
): Tween {
  getActiveNodeState(node);

  const timeline = createTweenTimeline(options);

  const preparedGoal = prepareAnimationGoal(node, goal, 'tween');
  const goalKeys = preparedGoal.map(({ property }) => property);
  const initialName = getPropertiesSnapshot(node).Name;

  const completedEmitter = createSignalEmitter<[TweenPlaybackState]>();
  const completed = readonlySignal(completedEmitter);
  let playbackState: TweenPlaybackState = 'Idle';
  let starting = false;
  let startedAtMs = 0;
  let elapsedBeforePauseMs = 0;
  let tracks: readonly TweenTrack<Properties>[] = [];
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

    const resuming = playbackState === 'Paused';
    starting = true;

    try {
      if (!runner.claim(goalKeys)) {
        return;
      }

      const nextTracks = resuming ? tracks : captureTracks();
      const elapsed = resuming ? elapsedBeforePauseMs : 0;
      const startTime = performance.now() - elapsed;

      if (!timeline.instant) {
        runner.schedule();
      }

      tracks = nextTracks;
      startedAtMs = startTime;
      elapsedBeforePauseMs = elapsed;
    } catch (error) {
      if (!resuming) {
        runner.release(goalKeys);
      }

      throw error;
    } finally {
      starting = false;
    }

    playbackState = elapsedBeforePauseMs < timeline.delayMs ? 'Delayed' : 'Playing';

    if (timeline.instant) {
      complete();
    }
  }

  function captureTracks(): readonly TweenTrack<Properties>[] {
    // Cancellation listeners may have changed the node during the handoff.
    const latest = getPropertiesSnapshot(node);

    return preparedGoal.map(({ property, goal }) => {
      const name = String(property);
      const start = decomposeAnimationValue(latest[property], name);
      assertCompatibleAnimationValues(start, goal, name);

      return { property, start, goal };
    });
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

    const progress = timeline.sample(Math.max(0, timestamp - startedAtMs));

    if (progress === 'Delayed') {
      playbackState = 'Delayed';

      return;
    }

    playbackState = 'Playing';

    if (progress === 'Completed') {
      complete();

      return;
    }

    applyProgressOrCancel(progress);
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

    const easedProgress = timeline.easeProgress(progress);

    for (const { property, start, goal } of tracks) {
      animationPatch[property] = interpolateAnimationValue(
        start,
        goal,
        easedProgress,
      ) as Properties[keyof Properties];
    }

    runner.apply(animationPatch);
  }

  function complete(): void {
    const completingTracks = tracks;
    applyProgressOrCancel(timeline.finalProgress);

    if (tracks === completingTracks) {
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
