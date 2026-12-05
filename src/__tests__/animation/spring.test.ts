import {
  color3FromRGB,
  createFrame,
  createTween,
  createUIScale,
  createUIShadow,
  spring,
  udim2,
  udim2FromOffset,
  vector2,
} from 'framekit';
import { inspectInstance } from 'framekit/devtools';
import { describe, expect, it, vi } from 'vitest';

import { setupAnimationClock } from '../support/animation-clock.js';
import { destroyNodesAfterEach } from '../support/node-cleanup.js';

const { advance, settle } = setupAnimationClock();

const trackNode = destroyNodesAfterEach();

describe('spring animations', () => {
  it('releases a spring that could not request its first frame and allows a retry', () => {
    const frame = trackNode(createFrame());
    const animation = spring(frame);
    const request = requestAnimationFrame;
    const failure = new Error('Frame scheduling failed.');
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn(request).mockImplementationOnce(() => {
        throw failure;
      }),
    );

    expect(() => spring(frame, { Rotation: 45 })).toThrow(failure);
    expect(animation.isAnimating()).toBe(false);
    expect(inspectInstance(frame).animatedProperties).toEqual([]);

    spring(frame, { Rotation: 90 });
    settle();

    expect(frame.Rotation).toBe(90);
    expect(animation.isAnimating()).toBe(false);
  });

  it('preserves the same motion when all physical coefficients are scaled together', () => {
    const frame = trackNode(createFrame());
    const reference = trackNode(createFrame());
    const scale = 1e200;
    spring(frame, { Rotation: 100 }, { mass: scale, tension: 170 * scale, friction: 26 * scale });
    spring(reference, { Rotation: 100 });

    advance(100);

    expect(frame.Rotation).toBeCloseTo(reference.Rotation, 8);
  });

  it('keeps making progress under heavy damping', () => {
    const frame = trackNode(createFrame());
    spring(frame, { Rotation: 100 }, { friction: 1e12 });

    advance(1e12);

    expect(frame.Rotation).toBeCloseTo(100 * (1 - Math.exp(-0.17)), 6);
  });

  it('releases a spring whose motion exceeds the finite numeric range', () => {
    const largest = Number.MAX_VALUE;
    const frame = trackNode(createFrame({ Position: udim2FromOffset(largest, 0) }));
    const other = trackNode(createFrame());
    const animation = spring(frame, { Position: udim2FromOffset(-largest, 0) });
    spring(other, { Rotation: 90 });

    expect(() => advance()).toThrow(/finite/i);
    expect(animation.isAnimating()).toBe(false);
    expect(other.Rotation).toBeGreaterThan(0);

    frame.Position = udim2FromOffset(0, 0);
    spring(frame, { Position: udim2FromOffset(100, 0) });
    settle();
    expect(frame.Position.X.Offset).toBe(100);
    expect(other.Rotation).toBe(90);
  });

  it('starts from the value written during the previous tween’s cancellation', () => {
    const frame = trackNode(createFrame({ Rotation: 0 }));
    const reference = trackNode(createFrame({ Rotation: 90 }));
    const previous = createTween(frame, { Duration: 1 }, { Rotation: 45 });
    previous.completed.subscribe(() => {
      frame.Rotation = 90;
    });
    previous.play();

    spring(frame, { Rotation: 180 });
    spring(reference, { Rotation: 180 });
    advance(100);

    expect(frame.Rotation).toBeCloseTo(reference.Rotation);
  });

  it('measures elapsed time independently for a property started between frames', () => {
    const frame = trackNode(createFrame({ BackgroundTransparency: 0 }));
    const reference = trackNode(createFrame({ BackgroundTransparency: 0 }));
    spring(frame, { Rotation: 90 });
    advance(100);

    const now = vi.spyOn(performance, 'now').mockReturnValue(190);
    spring(frame, { BackgroundTransparency: 1 });
    spring(reference, { BackgroundTransparency: 1 });
    now.mockRestore();
    advance(100);

    expect(frame.BackgroundTransparency).toBeCloseTo(reference.BackgroundTransparency, 8);
  });

  it('advances the previous goal to the retarget time before applying the new one', () => {
    const frame = trackNode(createFrame({ Rotation: 0 }));
    const reference = trackNode(createFrame({ Rotation: 0 }));
    spring(frame, { Rotation: 180 });
    spring(reference, { Rotation: 180 });
    advance(100);

    const now = vi.spyOn(performance, 'now').mockReturnValue(190);
    spring(frame, { Rotation: 0 });
    now.mockRestore();
    advance(90);

    expect(frame.Rotation).toBeCloseTo(reference.Rotation, 8);
    spring(reference, { Rotation: 0 });
    advance(10);
    expect(frame.Rotation).toBeCloseTo(reference.Rotation, 8);
  });

  it('retains a goal retargeted by an observer on the settling frame', () => {
    const frame = trackNode(createFrame({ Rotation: 0 }));
    const controller = spring(frame);
    const completed = vi.fn();
    controller.completed.subscribe(completed);
    frame.onPropertyChanged('Rotation', (value) => {
      if (value === 90) {
        spring(frame, { Rotation: 180 });
      }
    });

    spring(frame, { Rotation: 90 });
    advance(10_000);

    expect(controller.isAnimating()).toBe(true);
    expect(completed).not.toHaveBeenCalled();
    settle();
    expect(frame.Rotation).toBe(180);
    expect(completed).toHaveBeenCalledOnce();
  });

  it('retains one spring controller per node', () => {
    const frame = trackNode(createFrame());
    const controller = spring(frame);

    expect(spring(frame)).toBe(controller);
    expect(spring(frame, { Rotation: 90 })).toBe(controller);
    expect(spring(trackNode(createFrame()))).not.toBe(controller);

    settle();

    expect(frame.Rotation).toBe(90);
    expect(controller.isAnimating()).toBe(false);
  });

  it('applies call settings only to properties in that goal', () => {
    const frame = trackNode(createFrame({ BackgroundTransparency: 0, Rotation: 0 }));
    const control = trackNode(createFrame({ BackgroundTransparency: 0 }));
    const slow = { tension: 40, friction: 12 } as const;

    spring(frame, { BackgroundTransparency: 1 }, slow);
    spring(control, { BackgroundTransparency: 1 }, slow);
    advance();
    spring(frame, { Rotation: 90 }, { tension: 400, friction: 40, mass: 2 });
    advance();

    expect(frame.BackgroundTransparency).toBe(control.BackgroundTransparency);
    expect(frame.Rotation).toBeGreaterThan(0);

    settle();

    expect(frame).toMatchObject({ BackgroundTransparency: 1, Rotation: 90 });
  });

  it('springs numbers and structured values exactly to their goals', () => {
    const frame = trackNode(
      createFrame({
        Position: udim2FromOffset(0, 0),
        Size: udim2FromOffset(100, 100),
        BackgroundColor3: color3FromRGB(0, 0, 0),
      }),
    );

    const controller = spring(frame);
    const completed = vi.fn();

    expect(controller.completed).not.toHaveProperty('emit');
    expect(controller.completed).not.toHaveProperty('clear');

    controller.completed.subscribe(completed);
    spring(frame, {
      Position: udim2(0.5, 20, 0.25, -10),
      Size: udim2FromOffset(240, 160),
      BackgroundColor3: color3FromRGB(120, 80, 200),
      BackgroundTransparency: 0.6,
    });

    expect(controller.isAnimating()).toBe(true);

    settle();

    expect(frame).toMatchObject({
      Position: udim2(0.5, 20, 0.25, -10),
      Size: udim2FromOffset(240, 160),
      BackgroundColor3: color3FromRGB(120, 80, 200),
      BackgroundTransparency: 0.6,
    });
    expect(controller.isAnimating()).toBe(false);
    expect(completed).toHaveBeenCalledOnce();
  });

  it('preserves velocity when retargeted', () => {
    const frame = trackNode(createFrame({ BackgroundTransparency: 0 }));
    const settings = { tension: 170, friction: 5 } as const;

    spring(frame, { BackgroundTransparency: 1 }, settings);

    for (let index = 0; index < 5; index += 1) {
      advance();
    }

    const beforeRetarget = frame.BackgroundTransparency;

    spring(frame, { BackgroundTransparency: 0 }, settings);
    advance();

    expect(frame.BackgroundTransparency).toBeGreaterThan(beforeRetarget);

    settle();

    expect(frame.BackgroundTransparency).toBe(0);
  });

  it.each([
    ['underdamped', 10],
    ['critically damped', 20],
    ['overdamped', 40],
  ] as const)('settles a %s spring exactly at its goal', (_, friction) => {
    const frame = trackNode(createFrame({ Rotation: 0 }));
    const controller = spring(frame, { Rotation: 90 }, { tension: 100, friction });
    advance();
    expect(frame.Rotation).toBeGreaterThan(0);
    expect(frame.Rotation).toBeLessThan(90);
    settle();
    expect(frame.Rotation).toBe(90);
    expect(controller.isAnimating()).toBe(false);
  });

  it('arbitrates property ownership with tweens in both directions', () => {
    const frame = trackNode(createFrame({ BackgroundTransparency: 0 }));
    const controller = spring(frame);

    spring(frame, { BackgroundTransparency: 1 });
    advance();

    const tween = createTween(frame, { Duration: 1 }, { BackgroundTransparency: 0.5 });

    tween.play();

    expect(controller.isAnimating()).toBe(false);

    spring(frame, { BackgroundTransparency: 0.25 });

    expect(tween.playbackState()).toBe('Cancelled');

    settle();

    expect(frame.BackgroundTransparency).toBe(0.25);
  });

  it('lets direct property changes take control from active animations', () => {
    const frame = trackNode(createFrame({ Rotation: 0, BackgroundTransparency: 0 }));
    const controller = spring(frame);

    spring(frame, { Rotation: 90 });
    advance();

    frame.Rotation = 12;

    expect(controller.isAnimating()).toBe(false);

    advance();

    expect(frame.Rotation).toBe(12);

    const tween = createTween(frame, { Duration: 1 }, { BackgroundTransparency: 1 });

    tween.play();
    advance();
    frame.setProperties({ BackgroundTransparency: 0.4 });

    expect(tween.playbackState()).toBe('Cancelled');
    expect(frame.BackgroundTransparency).toBe(0.4);
  });

  it('stops when a direct assignment keeps the current value', () => {
    const frame = trackNode(createFrame({ Rotation: 0 }));
    const controller = spring(frame);

    spring(frame, { Rotation: 90 });
    frame.Rotation = 0;

    expect(controller.isAnimating()).toBe(false);
    expect(frame.Rotation).toBe(0);
  });

  it('keeps an animation when a rejected assignment never takes effect', () => {
    const scale = trackNode(createUIScale());
    const controller = spring(scale);

    spring(scale, { Scale: 2 });

    expect(() => (scale.Scale = -1)).toThrow(/non-negative finite/);
    expect(controller.isAnimating()).toBe(true);

    settle();

    expect(scale.Scale).toBe(2);
  });

  it('stops individual properties and releases everything on destruction', () => {
    const frame = trackNode(createFrame());
    const controller = spring(frame);

    spring(frame, {
      BackgroundTransparency: 1,
      Position: udim2FromOffset(100, 100),
    });
    advance();

    const stoppedPosition = frame.Position;
    controller.stop('Position');

    expect(controller.isAnimating()).toBe(true);
    settle();
    expect(frame.Position).toEqual(stoppedPosition);
    expect(frame.BackgroundTransparency).toBe(1);
    spring(frame, { BackgroundTransparency: 0 });

    frame.destroy();

    expect(controller.isAnimating()).toBe(false);
    expect(() => spring(frame, { BackgroundTransparency: 0 })).toThrow(/destroyed/);
  });

  it('stops all properties without completing and can animate again', () => {
    const frame = trackNode(createFrame({ Rotation: 0 }));
    const controller = spring(frame, { Rotation: 90, BackgroundTransparency: 1 });
    const completed = vi.fn();
    controller.completed.subscribe(completed);
    advance();

    const rotation = frame.Rotation;
    controller.stop();
    controller.stop();
    settle();
    expect(controller.isAnimating()).toBe(false);
    expect(frame.Rotation).toBe(rotation);
    expect(completed).not.toHaveBeenCalled();
    spring(frame, { Rotation: 45 });
    settle();
    expect(frame.Rotation).toBe(45);
    expect(completed).toHaveBeenCalledOnce();
  });

  it('validates options and spring goals', () => {
    const frame = trackNode(createFrame());

    expect(() => spring(frame, { Rotation: 1 }, { tension: 0 })).toThrow(/tension/);
    expect(() => spring(frame, { Rotation: 1 }, { friction: Number.NaN })).toThrow(/friction/);
    expect(() => spring(frame, { Rotation: 1 }, { mass: 0 })).toThrow(/mass/);
    expect(() => spring(frame, { Rotation: 1 }, { restVelocity: -1 })).toThrow(/rest velocity/);

    expect(() => spring(frame, {})).toThrow(/goal property/);
    expect(() => spring(frame, { Missing: 1 } as never)).toThrow(
      /Unknown spring property "Missing"/,
    );
    expect(() => spring(frame, { BackgroundTransparency: Number.NaN })).toThrow(/animatable/);
  });

  it('rejects a goal that violates the property contract before scheduling it', () => {
    const frame = trackNode(createFrame());
    const scale = trackNode(createUIScale());

    scale.Parent = frame;

    const controller = spring(scale);

    expect(() => spring(scale, { Scale: -1 }, { tension: 170, friction: 5 })).toThrow(
      /invalid property values/,
    );
    expect(controller.isAnimating()).toBe(false);

    const replacement = createTween(scale, { Duration: 0 }, { Scale: 0.5 });

    replacement.play();

    expect(scale.Scale).toBe(0.5);
  });

  it('springs shadow properties through the same API', () => {
    const frame = trackNode(createFrame());
    const shadow = trackNode(createUIShadow());

    shadow.Parent = frame;
    spring(shadow, {
      Offset: vector2(12, 20),
      BlurRadius: 28,
      Transparency: 0.25,
    });
    settle();

    expect(shadow).toMatchObject({
      Offset: vector2(12, 20),
      BlurRadius: 28,
      Transparency: 0.25,
    });
    expect(frame.unsafeElement.style.boxShadow).toContain('12px 20px 28px 0px');
  });
});
