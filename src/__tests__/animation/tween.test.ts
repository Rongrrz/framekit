import {
  color3FromRGB,
  createFrame,
  createTween,
  createUIAspectRatioConstraint,
  createUIScale,
  spring,
  udim2FromOffset,
} from 'framekit';
import { inspectInstance } from 'framekit/devtools';
import { describe, expect, it, vi } from 'vitest';

import { setupAnimationClock } from '../support/animation-clock.js';
import { destroyNodesAfterEach } from '../support/node-cleanup.js';

const { advance } = setupAnimationClock();

const trackNode = destroyNodesAfterEach();

describe('tweens', () => {
  it.each(['initial play', 'resume'] as const)(
    'can retry %s after requesting a frame fails',
    (mode) => {
      const frame = trackNode(createFrame());
      const tween = createTween(frame, { Duration: 1, EasingStyle: 'Linear' }, { Rotation: 90 });

      if (mode === 'resume') {
        tween.play();
        advance(250);
        tween.pause();
      }

      const request = requestAnimationFrame;
      const failure = new Error('Frame scheduling failed.');
      vi.stubGlobal(
        'requestAnimationFrame',
        vi.fn(request).mockImplementationOnce(() => {
          throw failure;
        }),
      );

      expect(() => tween.play()).toThrow(failure);
      expect(tween.playbackState()).toBe(mode === 'resume' ? 'Paused' : 'Idle');
      expect(inspectInstance(frame).animatedProperties).toEqual(
        mode === 'resume' ? ['Rotation'] : [],
      );

      tween.play();
      advance(mode === 'resume' ? 750 : 1000);

      expect(frame.Rotation).toBe(90);
      expect(tween.playbackState()).toBe('Completed');
    },
  );

  it('disposes playback without destroying the target or retaining property ownership', () => {
    const frame = trackNode(createFrame({ Rotation: 0 }));
    const tween = createTween(frame, { Duration: 1 }, { Rotation: 90 });
    const completed = vi.fn();
    tween.completed.subscribe(completed);
    tween.play();
    advance(100);
    tween.dispose();
    tween.dispose();
    expect(completed.mock.calls).toEqual([['Cancelled']]);
    expect(() => tween.play()).toThrow(/disposed/);
    frame.Rotation = 50;
    advance(1000);
    expect(frame.Rotation).toBe(50);
    expect(frame.isDestroyed()).toBe(false);
  });

  it('stops a property handoff when the incoming tween is disposed by a cancellation listener', () => {
    const frame = trackNode(createFrame({ Rotation: 0 }));
    const outgoing = createTween(frame, { Duration: 1 }, { Rotation: 90 });
    const independent = createTween(frame, { Duration: 2 }, { Position: udim2FromOffset(50, 0) });
    const incoming = createTween(
      frame,
      { Duration: 1 },
      { BackgroundTransparency: 0.5, Rotation: 180, Position: udim2FromOffset(100, 0) },
    );
    outgoing.completed.subscribe(() => incoming.dispose());
    outgoing.play();
    independent.play();

    incoming.play();
    advance(1000);

    expect(incoming.playbackState()).toBe('Idle');
    expect(() => incoming.play()).toThrow(/disposed/);
    expect(frame.Rotation).toBe(0);
    expect(independent.playbackState()).toBe('Playing');

    const replacement = createTween(
      frame,
      { Duration: 0 },
      { BackgroundTransparency: 0.75, Rotation: 45 },
    );
    replacement.play();
    expect(frame.BackgroundTransparency).toBe(0.75);
    expect(frame.Rotation).toBe(45);
  });

  it('starts from the value written during the previous tween’s cancellation', () => {
    const frame = trackNode(createFrame({ Rotation: 0 }));
    const previous = createTween(frame, { Duration: 1 }, { Rotation: 45 });
    const incoming = createTween(frame, { Duration: 1, EasingStyle: 'Linear' }, { Rotation: 180 });
    previous.completed.subscribe(() => {
      frame.Rotation = 90;
    });
    previous.play();

    incoming.play();
    advance(500);

    expect(frame.Rotation).toBe(135);
  });

  it('starts once when its play method is called again during a handoff', () => {
    const frame = trackNode(createFrame({ Rotation: 0 }));
    const previous = createTween(frame, { Duration: 1 }, { Rotation: 45 });
    const incoming = createTween(frame, { Duration: 0 }, { Rotation: 180 });
    const completed = vi.fn();
    incoming.completed.subscribe(completed);
    previous.completed.subscribe(() => incoming.play());
    previous.play();

    incoming.play();

    expect(frame.Rotation).toBe(180);
    expect(completed).toHaveBeenCalledExactlyOnceWith('Completed');
  });

  it('acquires the whole goal after a cancellation callback writes an earlier property', () => {
    const frame = trackNode(createFrame({ BackgroundTransparency: 0, Rotation: 0 }));
    const previous = createTween(frame, { Duration: 1 }, { Rotation: 45 });
    const incoming = createTween(
      frame,
      { Duration: 1, EasingStyle: 'Linear' },
      { BackgroundTransparency: 1, Rotation: 180 },
    );
    previous.completed.subscribe(() => {
      frame.BackgroundTransparency = 0.6;
    });
    previous.play();

    incoming.play();
    advance(500);

    expect(incoming.playbackState()).toBe('Playing');
    expect(frame.BackgroundTransparency).toBeCloseTo(0.8);
    expect(frame.Rotation).toBe(90);
  });

  it('rechecks an earlier property claimed by a later cancellation callback', () => {
    const frame = trackNode(createFrame({ BackgroundTransparency: 0, Rotation: 0 }));
    const rotation = createTween(frame, { Duration: 1 }, { Rotation: 90 });
    const transparency = createTween(frame, { Duration: 1 }, { BackgroundTransparency: 0.5 });
    const replacement = createTween(frame, { Duration: 1 }, { Rotation: 135 });
    const incoming = createTween(
      frame,
      { Duration: 0 },
      { Rotation: 180, BackgroundTransparency: 1 },
    );
    transparency.completed.subscribe(() => replacement.play());
    rotation.play();
    transparency.play();

    incoming.play();

    expect(replacement.playbackState()).toBe('Cancelled');
    expect(incoming.playbackState()).toBe('Completed');
    expect(frame.Rotation).toBe(180);
    expect(frame.BackgroundTransparency).toBe(1);
  });

  it('accepts structural values consistently with direct property assignments', () => {
    const position = { ...udim2FromOffset(0, 0), tag: 'start' };
    const goal = { ...udim2FromOffset(100, 50), tag: 'goal' };
    const frame = trackNode(createFrame({ Position: position }));
    const tween = createTween(frame, { Duration: 1, EasingStyle: 'Linear' }, { Position: goal });

    tween.play();
    advance(500);
    expect(frame.Position).toEqual(udim2FromOffset(50, 25));
    advance(500);
    expect(frame.Position).toEqual(udim2FromOffset(100, 50));
  });

  it.each([
    { from: 0, style: 'Sine' },
    { from: 1e16, style: 'Linear' },
  ] as const)('finishes $style playback at the exact goal from $from', ({ from, style }) => {
    const frame = trackNode(createFrame({ Rotation: from }));
    const tween = createTween(
      frame,
      { Duration: 0.1, EasingStyle: style, EasingDirection: 'In' },
      { Rotation: 1 },
    );

    tween.play();
    advance(100);

    expect(tween.playbackState()).toBe('Completed');
    expect(frame.Rotation).toBe(1);
  });

  it('interpolates finite endpoints even when their distance would overflow', () => {
    const largest = Number.MAX_VALUE;
    const frame = trackNode(createFrame({ Rotation: largest }));
    const tween = createTween(
      frame,
      { Duration: 1, EasingStyle: 'Linear' },
      { Rotation: -largest },
    );

    tween.play();
    advance(500);
    expect(frame.Rotation).toBe(0);
    advance(500);
    expect(frame.Rotation).toBe(-largest);
    expect(tween.playbackState()).toBe('Completed');
  });

  it('keeps playback restarted by an observer on the old completion frame', () => {
    const frame = trackNode(createFrame({ Rotation: 0 }));
    const tween = createTween(frame, { Duration: 1, EasingStyle: 'Linear' }, { Rotation: 90 });
    const completed = vi.fn();
    let restarted = false;
    tween.completed.subscribe(completed);
    frame.onPropertyChanged('Rotation', (value) => {
      if (value === 90 && !restarted) {
        restarted = true;
        tween.cancel();
        frame.Rotation = 0;
        tween.play();
      }
    });

    tween.play();
    advance(1000);
    expect(tween.playbackState()).toBe('Playing');
    advance(500);
    expect(frame.Rotation).toBe(45);
    advance(500);
    expect(completed.mock.calls).toEqual([['Cancelled'], ['Completed']]);
  });

  it('honors a direct write of the animated value from a property observer', () => {
    const frame = trackNode(createFrame({ Rotation: 0 }));
    const tween = createTween(frame, { Duration: 1, EasingStyle: 'Linear' }, { Rotation: 90 });
    frame.onPropertyChanged('Rotation', (value) => {
      frame.Rotation = value;
    });

    tween.play();
    advance(500);

    expect(tween.playbackState()).toBe('Cancelled');
    advance(500);
    expect(frame.Rotation).toBe(45);
  });

  it.each(['setter', 'patch'])(
    'lets an unchanged %s write cancel playback without a change event',
    (mode) => {
      const frame = trackNode(createFrame({ Rotation: 0 }));
      const tween = createTween(frame, { Duration: 1 }, { Rotation: 90 });
      const changed = vi.fn();
      const completed = vi.fn();
      frame.onPropertyChanged('Rotation', changed);
      tween.completed.subscribe(completed);
      tween.play();
      frame.setProperties({});
      expect(tween.playbackState()).toBe('Playing');

      if (mode === 'setter') {
        frame.Rotation = 0;
      } else {
        frame.setProperties({ Rotation: 0 });
      }

      expect(tween.playbackState()).toBe('Cancelled');
      expect(completed).toHaveBeenCalledExactlyOnceWith('Cancelled');
      expect(changed).not.toHaveBeenCalled();
      advance(1000);
      expect(frame.Rotation).toBe(0);
    },
  );

  it('rejects discrete goals at runtime and snapshots structured goals at creation', () => {
    const frame = trackNode(createFrame());
    const position = { X: { Scale: 0, Offset: 100 }, Y: { Scale: 0, Offset: 40 } };
    const tween = createTween(frame, { Duration: 0 }, { Position: position });

    expect(() => createTween(frame, { Duration: 1 }, { ZIndex: 2 } as never)).toThrow(/discretely/);
    expect(() => spring(frame, { LayoutOrder: 2 } as never)).toThrow(/discretely/);
    position.X.Offset = 999;
    tween.play();

    expect(frame.Position).toEqual(udim2FromOffset(100, 40));
  });

  it('keeps active work when the browser frame function is replaced', () => {
    const first = trackNode(createFrame({ Rotation: 0 }));
    const second = trackNode(createFrame({ Rotation: 0 }));
    const firstTween = createTween(first, { Duration: 1, EasingStyle: 'Linear' }, { Rotation: 90 });

    const secondTween = createTween(
      second,
      { Duration: 1, EasingStyle: 'Linear' },
      { Rotation: 180 },
    );

    firstTween.play();
    vi.stubGlobal('requestAnimationFrame', vi.fn());
    secondTween.play();
    advance(500);

    expect(first.Rotation).toBe(45);
    expect(second.Rotation).toBe(90);
  });

  it('restarts completed and cancelled playback from the latest property value', () => {
    const frame = trackNode(createFrame({ Rotation: 0 }));
    const tween = createTween(frame, { Duration: 1, EasingStyle: 'Linear' }, { Rotation: 90 });
    const completed = vi.fn();

    tween.completed.subscribe(completed);
    tween.play();
    advance(1000);

    expect(frame.Rotation).toBe(90);
    expect(tween.playbackState()).toBe('Completed');

    frame.Rotation = 30;
    tween.play();
    advance(500);

    expect(frame.Rotation).toBe(60);

    tween.cancel();
    frame.Rotation = 10;
    tween.play();
    advance(500);

    expect(frame.Rotation).toBe(50);

    advance(500);

    expect(frame.Rotation).toBe(90);
    expect(completed.mock.calls).toEqual([['Completed'], ['Cancelled'], ['Completed']]);
  });

  it('repeats indefinitely until explicitly cancelled', () => {
    const frame = trackNode(createFrame({ Rotation: 0 }));

    const tween = createTween(
      frame,
      { Duration: 1, EasingStyle: 'Linear', RepeatCount: -1, Reverses: true },
      { Rotation: 90 },
    );

    tween.play();
    advance(4500);

    expect(frame.Rotation).toBe(45);
    expect(tween.playbackState()).toBe('Playing');

    tween.cancel();
    advance(1000);

    expect(frame.Rotation).toBe(45);
    expect(tween.playbackState()).toBe('Cancelled');
  });

  it('keeps a repeating tween playing when its traversal count exceeds the numeric range', () => {
    const frame = trackNode(createFrame());
    const tween = createTween(
      frame,
      { Duration: Number.MIN_VALUE, RepeatCount: -1, Reverses: true },
      { Rotation: 90 },
    );

    tween.play();
    advance(500);

    expect(tween.playbackState()).toBe('Playing');
    expect(Number.isFinite(frame.Rotation)).toBe(true);
  });

  it('finishes a large finite reverse repeat count at its total duration', () => {
    const frame = trackNode(createFrame());
    const tween = createTween(
      frame,
      { Duration: 1e-307, RepeatCount: Number.MAX_VALUE, Reverses: true },
      { Rotation: 90 },
    );

    tween.play();
    advance(25_000);
    expect(tween.playbackState()).toBe('Playing');
    advance(25_000);
    expect(tween.playbackState()).toBe('Completed');
    expect(frame.Rotation).toBe(0);
  });

  it('interpolates numbers and structured FrameKit values', () => {
    const frame = trackNode(
      createFrame({
        Position: udim2FromOffset(0, 10),
        BackgroundColor3: color3FromRGB(0, 50, 100),
      }),
    );

    const tween = createTween(
      frame,
      { Duration: 1, EasingStyle: 'Linear' },
      {
        Position: udim2FromOffset(100, 30),
        BackgroundColor3: color3FromRGB(100, 100, 200),
        BackgroundTransparency: 1,
      },
    );

    tween.play();
    advance(500);

    expect(frame).toMatchObject({
      Position: udim2FromOffset(50, 20),
      BackgroundColor3: color3FromRGB(50, 75, 150),
      BackgroundTransparency: 0.5,
    });
    expect(tween.playbackState()).toBe('Playing');

    advance(500);

    expect(frame.Position).toEqual(udim2FromOffset(100, 30));
    expect(tween.playbackState()).toBe('Completed');
  });

  it('constrains easing overshoot to a property domain', () => {
    const frame = trackNode(createFrame({ BackgroundTransparency: 0 }));

    const tween = createTween(
      frame,
      { Duration: 1, EasingStyle: 'Back', EasingDirection: 'Out' },
      { BackgroundTransparency: 1 },
    );

    tween.play();
    expect(() => advance(750)).not.toThrow();
    expect(frame.BackgroundTransparency).toBe(1);
  });

  it('reaches a small positive aspect ratio after constraining easing undershoot', () => {
    const constraint = trackNode(createUIAspectRatioConstraint({ AspectRatio: 1 }));
    const goal = 1e-20;
    const tween = createTween(
      constraint,
      { Duration: 1, EasingStyle: 'Back', EasingDirection: 'Out' },
      { AspectRatio: goal },
    );

    tween.play();
    advance(500);
    expect(constraint.AspectRatio).toBeGreaterThan(0);

    advance(500);
    expect(tween.playbackState()).toBe('Completed');
    expect(constraint.AspectRatio).toBe(goal);
  });

  it.each([
    ['In', 5.625],
    ['Out', 39.375],
    ['InOut', 11.25],
  ] as const)(
    'applies the %s easing direction to playback progress',
    (EasingDirection, expected) => {
      const frame = trackNode(createFrame({ Rotation: 0 }));

      const tween = createTween(
        frame,
        { Duration: 1, EasingStyle: 'Quad', EasingDirection },
        { Rotation: 90 },
      );

      tween.play();
      advance(250);
      expect(frame.Rotation).toBe(expected);
      advance(750);
      expect(frame.Rotation).toBe(90);
      expect(tween.playbackState()).toBe('Completed');
    },
  );

  it('supports delay, pause, resume, and cancellation', () => {
    const frame = trackNode(createFrame({ BackgroundTransparency: 0 }));

    const tween = createTween(
      frame,
      { Duration: 1, EasingStyle: 'Linear', EasingDirection: 'In', Delay: 0.25 },
      {
        BackgroundTransparency: 1,
      },
    );

    const completed = vi.fn();

    tween.completed.subscribe(completed);
    tween.play();
    advance(200);

    expect(tween.playbackState()).toBe('Delayed');
    expect(frame.BackgroundTransparency).toBe(0);

    tween.pause();
    advance(300);
    tween.play();
    advance(550);

    expect(frame.BackgroundTransparency).toBeCloseTo(0.5);

    tween.cancel();

    expect(tween.playbackState()).toBe('Cancelled');
    expect(completed).toHaveBeenCalledWith('Cancelled');
  });

  it('lets a direct assignment cancel a paused tween', () => {
    const frame = trackNode(createFrame({ Rotation: 0 }));
    const tween = createTween(frame, { Duration: 1 }, { Rotation: 90 });

    tween.play();
    advance(250);
    tween.pause();

    frame.Rotation = 12;

    expect(tween.playbackState()).toBe('Cancelled');
    expect(frame.Rotation).toBe(12);
  });

  it('returns to the start when reversing and completes repeats', () => {
    const frame = trackNode(createFrame({ BackgroundTransparency: 0 }));

    const tween = createTween(
      frame,
      {
        Duration: 0.1,
        EasingStyle: 'Linear',
        EasingDirection: 'In',
        RepeatCount: 1,
        Reverses: true,
      },
      {
        BackgroundTransparency: 1,
      },
    );

    tween.play();
    advance(100);

    expect(frame.BackgroundTransparency).toBe(1);

    advance(100);

    expect(frame.BackgroundTransparency).toBe(0);

    advance(100);

    expect(frame.BackgroundTransparency).toBe(1);

    advance(100);

    expect(frame.BackgroundTransparency).toBe(0);
    expect(tween.playbackState()).toBe('Completed');
  });

  it('cancels conflicting tweens but allows disjoint properties', () => {
    const frame = trackNode(createFrame());
    const first = createTween(frame, { Duration: 1 }, { BackgroundTransparency: 1 });
    const second = createTween(frame, { Duration: 1 }, { BackgroundTransparency: 0.5 });

    const position = createTween(
      frame,
      { Duration: 1 },
      {
        Position: udim2FromOffset(100, 100),
      },
    );

    first.play();
    position.play();
    second.play();

    expect(first.playbackState()).toBe('Cancelled');
    expect(position.playbackState()).toBe('Playing');
    expect(second.playbackState()).toBe('Playing');
  });

  it('keeps ownership consistent when cancellation listeners start another tween', () => {
    const frame = trackNode(createFrame({ BackgroundTransparency: 0 }));

    const first = createTween(
      frame,
      { Duration: 1, EasingStyle: 'Linear' },
      {
        BackgroundTransparency: 1,
      },
    );

    const reentrant = createTween(
      frame,
      { Duration: 1, EasingStyle: 'Linear' },
      {
        BackgroundTransparency: 0.75,
      },
    );

    const latest = createTween(
      frame,
      { Duration: 1, EasingStyle: 'Linear' },
      {
        BackgroundTransparency: 0.5,
      },
    );

    first.completed.subscribe(() => reentrant.play());
    first.play();
    latest.play();

    expect(first.playbackState()).toBe('Cancelled');
    expect(reentrant.playbackState()).toBe('Cancelled');
    expect(latest.playbackState()).toBe('Playing');

    advance(500);

    expect(frame.BackgroundTransparency).toBe(0.25);
  });

  it('finishes zero-duration tweens and cancels playback with node destruction', () => {
    const frame = trackNode(createFrame());
    const instant = createTween(frame, { Duration: 0 }, { BackgroundTransparency: 1 });

    instant.play();

    expect(frame.BackgroundTransparency).toBe(1);
    expect(instant.playbackState()).toBe('Completed');

    const delayed = createTween(
      frame,
      { Duration: 0, EasingStyle: 'Linear', EasingDirection: 'In', Delay: 0.1 },
      {
        BackgroundTransparency: 0.5,
      },
    );

    delayed.play();
    advance(100);

    expect(frame.BackgroundTransparency).toBe(0.5);
    expect(delayed.playbackState()).toBe('Completed');

    const running = createTween(frame, { Duration: 1 }, { BackgroundTransparency: 0 });

    running.play();
    frame.destroy();

    expect(running.playbackState()).toBe('Cancelled');
    expect(() => running.play()).toThrow(/destroyed/);
  });

  it('reports cancellation listener failures without changing destruction', () => {
    const frame = trackNode(createFrame());
    const tween = createTween(frame, { Duration: 1 }, { BackgroundTransparency: 1 });
    const reportError = vi.fn();

    const listener = vi.fn(() => {
      throw new Error('listener failed');
    });

    vi.stubGlobal('reportError', reportError);
    tween.completed.subscribe(listener);
    tween.play();

    expect(() => frame.destroy()).not.toThrow();
    expect(tween.playbackState()).toBe('Cancelled');
    expect(tween.completed).not.toHaveProperty('emit');
    expect(tween.completed).not.toHaveProperty('clear');
    expect(listener).toHaveBeenCalledOnce();
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'listener failed' }),
    );
  });

  it('keeps a direct property write in control when observers fail', () => {
    const frame = trackNode(createFrame({ Rotation: 0 }));
    const tween = createTween(frame, { Duration: 1 }, { Rotation: 90 });
    const reportError = vi.fn();
    const changed = vi.fn();

    vi.stubGlobal('reportError', reportError);
    tween.completed.subscribe(() => {
      throw new Error('cancel listener failed');
    });

    frame.onPropertyChanged('Rotation', () => {
      throw new Error('property listener failed');
    });
    frame.onPropertyChanged('Rotation', changed);
    tween.play();

    expect(() => (frame.Rotation = 10)).not.toThrow();
    expect(frame.Rotation).toBe(10);
    expect(tween.playbackState()).toBe('Cancelled');
    expect(changed).toHaveBeenCalledWith(10, 0);
    expect(reportError).toHaveBeenCalledTimes(2);
  });

  it('does not let completion observers block an ownership handoff', () => {
    const frame = trackNode(createFrame({ Rotation: 0, BackgroundTransparency: 0 }));
    const existing = createTween(frame, { Duration: 1 }, { BackgroundTransparency: 1 });

    const interrupted = createTween(
      frame,
      { Duration: 1 },
      { Rotation: 90, BackgroundTransparency: 0.5 },
    );

    const reportError = vi.fn();

    vi.stubGlobal('reportError', reportError);
    existing.completed.subscribe(() => {
      throw new Error('cancel listener failed');
    });
    existing.play();

    expect(() => interrupted.play()).not.toThrow();
    expect(existing.playbackState()).toBe('Cancelled');
    expect(interrupted.playbackState()).toBe('Playing');
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'cancel listener failed' }),
    );
  });

  it('releases every directly assigned property when several cancellation listeners fail', () => {
    const frame = trackNode(createFrame({ Rotation: 0, BackgroundTransparency: 0 }));
    const rotation = createTween(frame, { Duration: 1 }, { Rotation: 90 });
    const transparency = createTween(frame, { Duration: 1 }, { BackgroundTransparency: 1 });
    const reportError = vi.fn();

    vi.stubGlobal('reportError', reportError);
    rotation.completed.subscribe(() => {
      throw new Error('rotation cancellation failed');
    });

    transparency.completed.subscribe(() => {
      throw new Error('transparency cancellation failed');
    });
    rotation.play();
    transparency.play();

    expect(() => frame.setProperties({ Rotation: 10, BackgroundTransparency: 0.5 })).not.toThrow();
    expect(frame).toMatchObject({ Rotation: 10, BackgroundTransparency: 0.5 });
    expect(rotation.playbackState()).toBe('Cancelled');
    expect(transparency.playbackState()).toBe('Cancelled');
    expect(reportError).toHaveBeenCalledTimes(2);
  });

  it('validates tween configuration and goal values', () => {
    const frame = trackNode(createFrame());

    expect(() => createTween(frame, { Duration: -1 }, { Rotation: 1 })).toThrow(/duration/);
    expect(() => createTween(frame, { Duration: 1, RepeatCount: -2 }, { Rotation: 1 })).toThrow(
      /repeat count/,
    );
    expect(() => createTween(frame, { Duration: 1 }, {})).toThrow(/goal property/);
    expect(() => createTween(frame, { Duration: 1 }, { Missing: 1 } as never)).toThrow(
      /Unknown tween property "Missing"/,
    );

    expect(() =>
      createTween(frame, { Duration: 1 }, { BackgroundTransparency: Number.NaN }),
    ).toThrow(
      expect.objectContaining({
        name: 'TypeError',
        message: expect.stringMatching(/compatible tweenable/),
        cause: expect.any(TypeError),
      }),
    );
  });

  it('rejects a goal that violates the property contract before playback', () => {
    const frame = trackNode(createFrame());
    const scale = trackNode(createUIScale());

    scale.Parent = frame;

    expect(() => createTween(scale, { Duration: 0 }, { Scale: -1 })).toThrow(
      /invalid property values/,
    );

    const valid = createTween(scale, { Duration: 0 }, { Scale: 0.5 });

    valid.play();

    expect(valid.playbackState()).toBe('Completed');
    expect(scale.Scale).toBe(0.5);
  });
});
