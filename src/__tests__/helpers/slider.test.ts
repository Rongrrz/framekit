import {
  bindSlider,
  createFrame,
  createObservableValue,
  createTextButton,
  udim2,
  vector2,
} from 'framekit';
import { expect, it, vi } from 'vitest';

import { destroyNodesAfterEach } from '../support/node-cleanup.js';

const own = destroyNodesAfterEach();

const createSlider = (initial = 0) => {
  const track = own(createFrame());
  const thumb = own(createTextButton());
  thumb.Parent = track;
  const value = createObservableValue(initial);

  return { track, thumb, value };
};

it('positions ordinary button thumbs from state and restores caller geometry and attributes', () => {
  const { track, thumb, value } = createSlider(25);
  const position = thumb.Position;
  const anchor = thumb.AnchorPoint;
  track.unsafeElement.style.setProperty('touch-action', 'manipulation', 'important');
  thumb.unsafeElement.tabIndex = 3;
  const dispose = bindSlider(track, thumb, { value });
  expect(thumb.ClassName).toBe('TextButton');
  expect(thumb.Position).toEqual(udim2(0.25, 0, 0.5, 0));
  expect(thumb.AnchorPoint).toEqual(vector2(0.5, 0.5));
  value.set(75);
  expect(thumb.Position).toEqual(udim2(0.75, 0, 0.5, 0));
  dispose();
  dispose();
  value.set(100);
  expect(thumb.Position).toEqual(position);
  expect(thumb.AnchorPoint).toEqual(anchor);
  expect(thumb.unsafeElement.tabIndex).toBe(3);
  expect(thumb.unsafeElement.hasAttribute('role')).toBe(false);
  expect(track.unsafeElement.style.touchAction).toBe('manipulation');
  expect(track.unsafeElement.style.getPropertyPriority('touch-action')).toBe('important');
});

it('snaps fractional keyboard steps and reaches endpoints outside the step grid', () => {
  const { track, thumb, value } = createSlider(0.2);
  bindSlider(track, thumb, { value, min: 0.1, max: 0.45, step: 0.1, orientation: 'Vertical' });
  const key = (key: string): void => {
    thumb.unsafeElement.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
  };

  key('ArrowUp');
  expect(value.get()).toBe(0.3);
  key('End');
  expect(value.get()).toBe(0.45);
  expect(thumb.Position).toEqual(udim2(0.5, 0, 0, 0));
  key('ArrowDown');
  expect(value.get()).toBe(0.4);
  key('PageDown');
  expect(value.get()).toBe(0.1);
  thumb.Disabled = true;
  key('ArrowUp');
  expect(value.get()).toBe(0.1);
  expect(thumb.unsafeElement.tabIndex).toBe(-1);
});

it('preserves small keyboard increments on a large nonzero range', () => {
  const min = 1_000_000_000_000_000;
  const { track, thumb, value } = createSlider(min);
  bindSlider(track, thumb, { value, min, max: min + 20, step: 0.25 });

  const press = (key: string): void => {
    thumb.unsafeElement.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
  };

  press('ArrowRight');
  expect(value.get()).toBe(min + 0.25);
  press('ArrowRight');
  expect(value.get()).toBe(min + 0.5);
  press('ArrowLeft');
  expect(value.get()).toBe(min + 0.25);
  expect(thumb.unsafeElement.getAttribute('aria-valuenow')).toBe(String(min + 0.25));
});

it.each([
  { min: 0, step: Number.MIN_VALUE, x: 50, expected: 0.25, fraction: 0.25 },
  { min: -1e16, step: 1, x: 200, expected: 1, fraction: 1 },
])('maps pointer input across the range with minimum $min and step $step', (options) => {
  const { min, step, x, expected, fraction } = options;
  const { track, thumb, value } = createSlider(min);
  vi.spyOn(track.unsafeElement, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 200, 20),
  );
  bindSlider(track, thumb, { value, min, max: 1, step });

  track.unsafeElement.dispatchEvent(
    new PointerEvent('pointerdown', { pointerId: 7, button: 0, clientX: x, cancelable: true }),
  );

  expect(value.get()).toBe(expected);
  expect(thumb.Position).toEqual(udim2(fraction, 0, 0.5, 0));
});

it('releases pointer capture when disabled, reparented, or destroyed', () => {
  const { track, thumb, value } = createSlider();
  vi.spyOn(track.unsafeElement, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 200, 20),
  );
  let captured: number | undefined;
  Object.assign(thumb.unsafeElement, {
    setPointerCapture: (id: number) => {
      captured = id;
    },
    hasPointerCapture: (id: number) => captured === id,
    releasePointerCapture: () => {
      captured = undefined;
    },
  });
  bindSlider(track, thumb, { value });
  const down = (): void => {
    track.unsafeElement.dispatchEvent(
      new PointerEvent('pointerdown', {
        pointerId: 7,
        button: 0,
        clientX: 100,
        cancelable: true,
      }),
    );
  };

  down();
  expect(value.get()).toBe(50);
  expect(captured).toBe(7);

  thumb.unsafeElement.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 8 }));
  thumb.unsafeElement.dispatchEvent(
    new PointerEvent('pointermove', { pointerId: 7, clientX: 150 }),
  );
  expect(value.get()).toBe(75);
  expect(captured).toBe(7);

  thumb.Disabled = true;
  expect(captured).toBeUndefined();
  thumb.Disabled = false;

  down();
  thumb.Parent = own(createFrame());
  thumb.unsafeElement.dispatchEvent(
    new PointerEvent('pointermove', { pointerId: 7, clientX: 200 }),
  );
  expect(captured).toBeUndefined();
  expect(value.get()).toBe(50);

  thumb.Parent = track;
  down();
  thumb.destroy();
  expect(captured).toBeUndefined();
  thumb.unsafeElement.dispatchEvent(
    new PointerEvent('pointermove', { pointerId: 7, clientX: 200 }),
  );
  expect(value.get()).toBe(50);
  expect(track.unsafeElement.style.touchAction).toBe('');
});

it.each(['disables the thumb', 'moves the thumb to a different parent'] as const)(
  'does not capture the pointer if focusing the thumb %s',
  (change) => {
    const { track, thumb, value } = createSlider();
    const capture = vi.fn();
    Object.assign(thumb.unsafeElement, {
      setPointerCapture: capture,
      hasPointerCapture: () => false,
    });
    vi.spyOn(track.unsafeElement, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, 200, 20),
    );
    document.body.append(track.unsafeElement);
    bindSlider(track, thumb, { value });
    thumb.on('focus', () => {
      if (change === 'disables the thumb') {
        thumb.Disabled = true;
      } else {
        thumb.Parent = own(createFrame());
      }
    });

    track.unsafeElement.dispatchEvent(
      new PointerEvent('pointerdown', { pointerId: 7, button: 0, clientX: 100, cancelable: true }),
    );

    expect(capture).not.toHaveBeenCalled();
    expect(value.get()).toBe(0);
  },
);

it('rejects invalid range, value, or hierarchy before changing the thumb', () => {
  const { track, thumb, value } = createSlider();

  for (const options of [
    { value, min: 10, max: 0 },
    { value, step: 0 },
    { value: createObservableValue(NaN) },
    { value: createObservableValue(101) },
  ]) {
    expect(() => bindSlider(track, thumb, options)).toThrow();
    expect(thumb.unsafeElement.hasAttribute('role')).toBe(false);
  }

  thumb.Parent = undefined;
  expect(() => bindSlider(track, thumb, { value })).toThrow(/parented/);
});

it('restores geometry and input state if value subscription fails', () => {
  const { track, thumb, value } = createSlider();
  const { AnchorPoint, Position } = thumb;
  track.unsafeElement.style.setProperty('touch-action', 'manipulation');
  const source = {
    ...value,
    onChange: () => {
      throw new Error('Subscription failed.');
    },
  };

  expect(() => bindSlider(track, thumb, { value: source })).toThrow('Subscription failed.');
  thumb.unsafeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', cancelable: true }));

  expect(value.get()).toBe(0);
  expect(thumb.AnchorPoint).toEqual(AnchorPoint);
  expect(thumb.Position).toEqual(Position);
  expect(thumb.unsafeElement.hasAttribute('role')).toBe(false);
  expect(track.unsafeElement.style.getPropertyValue('touch-action')).toBe('manipulation');
});

it('keeps geometry and semantics current when a property observer changes the value again', () => {
  const { track, thumb, value } = createSlider();
  bindSlider(track, thumb, { value });
  thumb.onPropertyChanged('Position', () => {
    if (value.get() === 50) {
      value.set(75);
    }
  });
  value.set(50);
  expect(thumb.Position).toEqual(udim2(0.75, 0, 0.5, 0));
  expect(thumb.unsafeElement.getAttribute('aria-valuenow')).toBe('75');
});

it('keeps the corrected value when an earlier source listener changes it', () => {
  const { track, thumb, value } = createSlider();
  value.onChange((next) => {
    if (next === 50) {
      value.set(75);
    }
  });
  bindSlider(track, thumb, { value });

  value.set(50);

  expect(thumb.Position).toEqual(udim2(0.75, 0, 0.5, 0));
  expect(thumb.unsafeElement.getAttribute('aria-valuenow')).toBe('75');
});
