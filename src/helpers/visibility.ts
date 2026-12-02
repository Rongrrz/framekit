import { createTween, type Tween } from '#animation/tween/tween.js';
import type { CanvasGroup } from '#elements/canvas-group.js';
import { preserveAttributes } from '#internal/dom/attributes.js';
import { runCleanups, withCleanupOnError } from '#internal/errors.js';
import { assertBoolean, assertNonNegativeFinite } from '#internal/validation.js';
import type { Unsubscribe } from '#state/signal.js';
import type { ReadonlyObservableValue } from '#state/value.js';

import { watchOwnedValue } from './owned-value.js';

/** Timing for a visibility fade. Reduced motion preferences make changes immediate. */
export type VisibilityOptions = Readonly<{
  /** Fade duration in seconds. Defaults to 0.18; zero changes visibility immediately. */
  duration?: number;
}>;

const bindings = new WeakMap<CanvasGroup, Unsubscribe>();

/**
 * Fades a group with an observable boolean. Hiding disables interaction immediately and
 * releases its layout slot after the fade. Initial visibility is applied without animation.
 * Disposing restores the previous visibility, transparency, and accessibility attributes.
 */
export function bindVisibility(
  group: CanvasGroup,
  visible: ReadonlyObservableValue<boolean>,
  options: VisibilityOptions = {},
): Unsubscribe {
  const duration = options.duration ?? 0.18;
  assertNonNegativeFinite(duration, 'Visibility duration');
  assertBoolean(visible.get(), 'Visibility');

  if (group.isDestroyed()) {
    throw new Error('Visibility target has been destroyed.');
  }

  bindings.get(group)?.();
  const element = group.unsafeElement;
  const reducedMotion = element.ownerDocument.defaultView?.matchMedia?.(
    '(prefers-reduced-motion: reduce)',
  );
  const original = {
    visible: group.Visible,
    transparency: group.GroupTransparency,
    inert: element.inert,
  };
  const restoreAria = preserveAttributes(element, ['aria-hidden']);
  const stops: Unsubscribe[] = [];
  let tween: Tween | undefined;
  let showing: boolean | undefined;

  const cancel = (): void => {
    const previous = tween;
    tween = undefined;
    previous?.dispose();
  };

  const update = (next: boolean, animate: boolean): void => {
    assertBoolean(next, 'Visibility');
    cancel();
    showing = next;
    element.inert = !next || original.inert;
    element.setAttribute('aria-hidden', String(!next));

    if (!animate || duration === 0 || reducedMotion?.matches) {
      group.setProperties({ Visible: next, GroupTransparency: next ? 0 : 1 });

      return;
    }

    const transition = createTween(
      group,
      { Duration: duration },
      { GroupTransparency: next ? 0 : 1 },
    );
    tween = transition;
    transition.completed.subscribe((state) => {
      if (tween !== transition) {
        return;
      }

      cancel();

      if (state === 'Completed' && !next) {
        group.Visible = false;
      }
    });

    withCleanupOnError(
      () => {
        group.Visible = true;

        // Writing Visible can synchronously replace or dispose this transition.
        if (tween === transition) {
          transition.play();
        }
      },
      () => {
        if (tween === transition) {
          cancel();
        }
      },
      'Visibility transition and cleanup failed.',
    );
  };

  const dispose = (): void => {
    if (bindings.get(group) !== dispose) {
      return;
    }

    bindings.delete(group);
    runCleanups(
      [
        ...stops,
        cancel,
        () => {
          if (!group.isDestroyed()) {
            element.inert = original.inert;
            restoreAria();
            group.setProperties({
              Visible: original.visible,
              GroupTransparency: original.transparency,
            });
          }
        },
      ],
      'Multiple visibility cleanups failed.',
    );
  };

  return withCleanupOnError(
    () => {
      stops.push(group.onDestroy(dispose));
      bindings.set(group, dispose);

      if (reducedMotion) {
        const updateMotion = (): void => {
          if (reducedMotion.matches && showing !== undefined) {
            update(showing, false);
          }
        };

        reducedMotion.addEventListener('change', updateMotion);
        stops.push(() => reducedMotion.removeEventListener('change', updateMotion));
      }

      const unwatch = watchOwnedValue(group, visible, () => {
        // An earlier listener can publish a newer value before this emission reaches us.
        const next = visible.get();

        if (bindings.get(group) === dispose && (showing === undefined || next !== showing)) {
          update(next, showing !== undefined);
        }
      });

      if (bindings.get(group) === dispose) {
        stops.push(unwatch);
      } else {
        unwatch();
      }

      return dispose;
    },
    dispose,
    'Visibility setup and cleanup failed.',
  );
}
