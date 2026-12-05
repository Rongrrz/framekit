import { createFrame, createObservableValue } from 'framekit';
import { describe, expect, it, vi } from 'vitest';

import { watchOwnedValue } from '../../helpers/owned-value.js';

describe('owned value subscriptions', () => {
  it('preserves initial delivery and cleanup failures without retaining ownership', () => {
    const owner = createFrame();
    const deliveryFailure = new Error('initial delivery failed');
    const cleanupFailure = new Error('source cleanup failed');
    const unsubscribe = vi.fn(() => {
      throw cleanupFailure;
    });

    const source = { get: () => 1, onChange: () => unsubscribe };

    expect(() =>
      watchOwnedValue(owner, source, () => {
        throw deliveryFailure;
      }),
    ).toThrow(expect.objectContaining({ errors: [deliveryFailure, cleanupFailure] }));

    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(() => owner.destroy()).not.toThrow();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('publishes immediately and stops when its owner is destroyed', () => {
    const owner = createFrame();
    const value = createObservableValue(1);
    const listener = vi.fn();
    watchOwnedValue(owner, value, listener);
    value.set(2);
    owner.destroy();
    value.set(3);
    expect(listener.mock.calls).toEqual([[1], [2]]);
  });

  it('can be disposed repeatedly without destroying the owner', () => {
    const owner = createFrame();
    const value = createObservableValue(1);
    const listener = vi.fn();
    const dispose = watchOwnedValue(owner, value, listener);
    dispose();
    dispose();
    value.set(2);
    expect(listener.mock.calls).toEqual([[1]]);
    expect(owner.isDestroyed()).toBe(false);
    owner.destroy();
  });

  it('rejects a destroyed owner before notifying the listener', () => {
    const owner = createFrame();
    owner.destroy();

    const listener = vi.fn();
    expect(() => watchOwnedValue(owner, createObservableValue(1), listener)).toThrow(/destroyed/);
    expect(listener).not.toHaveBeenCalled();
  });

  it('stops delivery when the immediate listener destroys its owner', () => {
    const owner = createFrame();
    const value = createObservableValue(1);
    const listener = vi.fn(() => owner.destroy());
    const dispose = watchOwnedValue(owner, value, listener);
    value.set(2);
    dispose();
    expect(listener).toHaveBeenCalledOnce();
  });

  it('skips an update when an earlier listener destroys the owner in the same emission', () => {
    const owner = createFrame();
    const value = createObservableValue(1);
    const listener = vi.fn();
    value.onChange(() => owner.destroy());
    watchOwnedValue(owner, value, listener);

    value.set(2);

    expect(listener.mock.calls).toEqual([[1]]);
  });

  it('releases a subscription if the source destroys the owner while subscribing', () => {
    const owner = createFrame();
    const value = createObservableValue(1);
    const listener = vi.fn();
    const unsubscribe = vi.fn();
    const source = {
      get: value.get,
      onChange: (receive: (next: number) => void) => {
        unsubscribe.mockImplementation(value.onChange(receive));
        owner.destroy();

        return unsubscribe;
      },
    };

    watchOwnedValue(owner, source, listener)();
    value.set(2);

    expect(listener).not.toHaveBeenCalled();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });

  it('can release a source that publishes a change during subscription when initial delivery fails', () => {
    const owner = createFrame();
    const failure = new Error('initial delivery failed');
    let current = 1;
    const unsubscribe = vi.fn();
    const source = {
      get: () => current,
      onChange: (receive: (next: number) => void) => {
        current = 2;
        receive(current);

        return unsubscribe;
      },
    };
    const listener = vi.fn(() => {
      throw failure;
    });

    expect(() => watchOwnedValue(owner, source, listener)).toThrow(failure);
    expect(listener).toHaveBeenCalledExactlyOnceWith(2);
    expect(unsubscribe).toHaveBeenCalledOnce();
    owner.destroy();
    expect(unsubscribe).toHaveBeenCalledOnce();
  });
});

it('subscribes before immediate delivery so reentrant updates are not lost', () => {
  const owner = createFrame();
  const value = createObservableValue(1);
  const seen: number[] = [];
  watchOwnedValue(owner, value, (next) => {
    seen.push(next);

    if (next === 1) {
      value.set(2);
    }
  });
  expect(seen).toEqual([1, 2]);
  owner.destroy();
});

it('releases the subscription when initial delivery fails', () => {
  const owner = createFrame();
  const value = createObservableValue(1);

  const listener = vi.fn(() => {
    throw new Error('initial delivery');
  });

  expect(() => watchOwnedValue(owner, value, listener)).toThrow('initial delivery');
  value.set(2);
  expect(listener).toHaveBeenCalledOnce();
  owner.destroy();
});

it('keeps detached owners subscribed until destruction', () => {
  const parent = createFrame();
  const owner = createFrame();
  owner.Parent = parent;

  const value = createObservableValue(1);
  watchOwnedValue(owner, value, (next) => {
    owner.Name = String(next);
  });
  owner.Parent = undefined;
  value.set(2);
  expect(owner.Name).toBe('2');
  owner.destroy();
  value.set(3);
  parent.destroy();
});
