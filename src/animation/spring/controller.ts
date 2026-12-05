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
import type { AnimatableProperty, AnimationGoal } from '../runtime/types.js';
import {
  assertCompatibleAnimationValues,
  composeAnimationValue,
  decomposeAnimationValue,
  type AnimationValueKind,
} from '../runtime/value.js';
import {
  defaultSpringOptions,
  resolveSpringOptions,
  solveSpring,
  type ResolvedSpringOptions,
  type SpringSolution,
  type SpringOptions,
} from './physics.js';

export type { SpringOptions } from './physics.js';

/** Playback controls for the spring retained by one node. */
export type SpringController<Properties extends InstanceProperties = InstanceProperties> = {
  /** Stops one property, or every property when omitted, at its current value. */
  stop(property?: AnimatableProperty<Properties>): void;
  /** Reports whether any property is currently moving. */
  isAnimating(): boolean;
  /** Emits after every active property settles. */
  readonly completed: Signal<[]>;
};

export type SpringBinding<Properties extends InstanceProperties> = {
  controller: SpringController<Properties>;
  animate(goal: AnimationGoal<Properties>, options?: SpringOptions): void;
};

type PropertySpringState = {
  kind: AnimationValueKind;
  updatedAtMs: number;
  currentComponents: number[];
  goalComponents: number[];
  velocityComponents: number[];
  options: ResolvedSpringOptions;
};

/** Creates the internal retained spring state for a node. */
export function createSpringBinding<Properties extends InstanceProperties>(
  node: Instance<Properties>,
): SpringBinding<Properties> {
  getActiveNodeState(node);

  const springsByProperty = new Map<keyof Properties, PropertySpringState>();
  const animationPatch: Partial<Properties> = {};
  const settledProperties = new Map<keyof Properties, number[]>();
  const springSolution: SpringSolution = { value: 0, velocity: 0 };
  const completedEmitter = createSignalEmitter<[]>();
  const completed = readonlySignal(completedEmitter);

  const runner = createAnimationRunner(node, {
    frame: advanceSprings,
    cancelPropertyFromConflict: stopProperty,

    onDestroy: () => {
      springsByProperty.clear();
      completedEmitter.clear();
    },
  });

  function animate(goal: AnimationGoal<Properties>, options?: SpringOptions): void {
    assertUsable();

    const springOptions = resolveSpringOptions(options ?? {}, defaultSpringOptions);
    const preparedGoal = prepareAnimationGoal(node, goal, 'spring');
    const goalProperties = preparedGoal.map(({ property }) => property);

    if (!runner.claim(goalProperties)) {
      return;
    }

    const updates = new Map<keyof Properties, PropertySpringState>();

    try {
      const latest = getPropertiesSnapshot(node);
      const nowMs = performance.now();

      for (const { property, goal: target } of preparedGoal) {
        const existingSpring = springsByProperty.get(property);

        if (existingSpring) {
          const updated = {
            ...existingSpring,
            currentComponents: [...existingSpring.currentComponents],
            velocityComponents: [...existingSpring.velocityComponents],
          };
          // Velocity and displacement both evolve under the old goal up to the retarget time.
          advancePropertySpring(updated, nowMs, springSolution);
          updated.goalComponents = target.components;
          updated.options = springOptions;
          updates.set(property, updated);

          continue;
        }

        const start = decomposeAnimationValue(latest[property], String(property));
        assertCompatibleAnimationValues(start, target, String(property));
        updates.set(property, {
          kind: start.kind,
          updatedAtMs: nowMs,
          currentComponents: start.components,
          goalComponents: target.components,
          velocityComponents: start.components.map(() => 0),
          options: springOptions,
        });
      }

      runner.schedule();
    } catch (error) {
      runner.release(goalProperties.filter((property) => !springsByProperty.has(property)));

      throw error;
    }

    for (const [property, state] of updates) {
      springsByProperty.set(property, state);
    }
  }

  function stop(property?: AnimatableProperty<Properties>): void {
    assertUsable();

    if (property !== undefined) {
      stopProperty(property as keyof Properties);

      return;
    }

    stopAllProperties();
  }

  function stopAllProperties(): void {
    const properties = Array.from(springsByProperty.keys());
    springsByProperty.clear();

    for (const property of properties) {
      delete animationPatch[property];
    }

    runner.release(properties);
    runner.cancelFrame();
  }

  function stopProperty(property: keyof Properties): void {
    if (!springsByProperty.delete(property)) {
      return;
    }

    delete animationPatch[property];
    runner.release([property]);

    if (springsByProperty.size === 0) {
      runner.cancelFrame();
    }
  }

  function advanceSprings(timestampMs: number): void {
    if (springsByProperty.size === 0 || runner.isDestroyed()) {
      runner.cancelFrame();

      return;
    }

    settledProperties.clear();

    try {
      for (const [property, springState] of springsByProperty) {
        if (advancePropertySpring(springState, timestampMs, springSolution)) {
          settledProperties.set(property, springState.goalComponents);
        }

        animationPatch[property] = composeAnimationValue(
          springState.kind,
          springState.currentComponents,
        ) as Properties[keyof Properties];
      }

      runner.apply(animationPatch);
    } catch (error) {
      stopAllProperties();

      throw error;
    }

    for (const [property, goal] of settledProperties) {
      // Property observers can stop or retarget a spring while its final value is rendered.
      if (springsByProperty.get(property)?.goalComponents !== goal) {
        settledProperties.delete(property);

        continue;
      }

      springsByProperty.delete(property);
      delete animationPatch[property];
    }

    runner.release([...settledProperties.keys()]);

    if (springsByProperty.size === 0) {
      runner.cancelFrame();

      if (settledProperties.size > 0) {
        emitSignalSafely(completedEmitter);
      }
    }
  }

  function assertUsable(): void {
    runner.assertUsable('Instance has been destroyed.');
  }

  const controller = Object.freeze({
    stop,
    isAnimating: () => springsByProperty.size > 0,
    completed,
  });

  return { controller, animate };
}

/** Advances every component together so structured values settle as a single property. */
function advancePropertySpring(
  state: PropertySpringState,
  timestampMs: number,
  solution: SpringSolution,
): boolean {
  const elapsedSeconds = Math.max(0, (timestampMs - state.updatedAtMs) / 1000);
  state.updatedAtMs = Math.max(state.updatedAtMs, timestampMs);
  let settled = true;

  for (let index = 0; index < state.currentComponents.length; index += 1) {
    const goal = state.goalComponents[index]!;

    const next = solveSpring(
      state.currentComponents[index]!,
      state.velocityComponents[index]!,
      goal,
      elapsedSeconds,
      state.options,
      solution,
    );

    if (!Number.isFinite(next.value) || !Number.isFinite(next.velocity)) {
      throw new RangeError('Spring motion exceeded the finite numeric range.');
    }

    state.currentComponents[index] = next.value;
    state.velocityComponents[index] = next.velocity;

    if (
      Math.abs(next.value - goal) > state.options.precision ||
      Math.abs(next.velocity) > state.options.restVelocity
    ) {
      settled = false;
    }
  }

  if (settled) {
    state.currentComponents = [...state.goalComponents];
    state.velocityComponents.fill(0);
  }

  return settled;
}
