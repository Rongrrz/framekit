import type { Instance, InstanceProperties } from '#internal/runtime/node/instance.js';
import * as lifecycle from '#internal/runtime/systems/lifecycle.js';

import {
  applyAnimationProperties,
  claimAnimationProperties,
  releaseAnimationProperties,
  type AnimationOwner,
} from './ownership.js';
import {
  cancelAnimationTask,
  isAnimationTaskScheduled,
  scheduleAnimationTask,
} from './scheduler.js';

type AnimationRunner<Properties extends InstanceProperties> = {
  claim(properties: readonly (keyof Properties)[]): boolean;
  release(properties: readonly (keyof Properties)[]): void;
  apply(patch: Partial<Properties>): void;
  schedule(): void;
  cancelFrame(): void;
  isScheduled(): boolean;
  isDestroyed(): boolean;
  assertUsable(message: string): void;
  dispose(): void;
};

type AnimationRunnerOptions<Properties extends InstanceProperties> = Readonly<{
  frame: (timestamp: number) => void;
  cancelPropertyFromConflict: (property: keyof Properties) => void;
  onDestroy: () => void;
}>;

/** Owns the scheduling, property claims, and node lifecycle shared by every animation. */
export function createAnimationRunner<Properties extends InstanceProperties>(
  node: Instance<Properties>,
  options: AnimationRunnerOptions<Properties>,
): AnimationRunner<Properties> {
  let disposed = false;

  const owner: AnimationOwner = {
    cancelPropertyFromConflict: (property) =>
      options.cancelPropertyFromConflict(property as keyof Properties),
    isDisposed: () => disposed,
  };

  function claim(properties: readonly (keyof Properties)[]): boolean {
    return claimAnimationProperties(node, properties, owner);
  }

  function release(properties: readonly (keyof Properties)[]): void {
    releaseAnimationProperties(node, owner, properties);
  }

  function apply(patch: Partial<Properties>): void {
    applyAnimationProperties(node, patch, owner);
  }

  function schedule(): void {
    scheduleAnimationTask(options.frame);
  }

  function cancelFrame(): void {
    cancelAnimationTask(options.frame);
  }

  function assertUsable(message: string): void {
    if (disposed || lifecycle.isDestroyed(node)) {
      throw new Error(message);
    }
  }

  function dispose(): void {
    if (disposed) {
      return;
    }

    disposed = true;
    unregisterDestroy();

    try {
      options.onDestroy();
    } finally {
      cancelFrame();
      releaseAnimationProperties(node, owner);
    }
  }

  const unregisterDestroy = lifecycle.onDestroy(node, dispose);

  return Object.freeze({
    claim,
    release,
    apply,
    schedule,
    cancelFrame,
    isScheduled: () => isAnimationTaskScheduled(options.frame),
    isDestroyed: () => disposed || lifecycle.isDestroyed(node),
    assertUsable,
    dispose,
  });
}
