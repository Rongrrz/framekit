import { createComputedValue, createObservableValue } from 'framekit';
import { describe, expect, it, vi } from 'vitest';

describe('computed values', () => {
  it('releases every dependency after a failed cleanup and can be observed again', () => {
    const first = createObservableValue(1);
    const second = createObservableValue(2);
    const derive = vi.fn(() => first.get() + second.get());
    const failure = new Error('unsubscribe failed');
    const source = {
      get: first.get,
      onChange: (listener: (value: number) => void) => {
        const stop = first.onChange(listener);

        return () => {
          stop();
          throw failure;
        };
      },
    };

    const total = createComputedValue([source, second], derive);
    const stop = total.onChange(() => undefined);
    expect(() => stop()).toThrow(failure);
    derive.mockClear();
    second.set(4);
    expect(derive).not.toHaveBeenCalled();

    const listener = vi.fn();
    const stopAgain = total.onChange(listener);
    first.set(3);
    expect(listener).toHaveBeenCalledExactlyOnceWith(7);
    expect(() => stopAgain()).toThrow(failure);
  });

  it('derives a readonly value from explicit dependencies', () => {
    const price = createObservableValue(4);
    const quantity = createObservableValue(3);
    const total = createComputedValue([price, quantity], () => price.get() * quantity.get());
    const listener = vi.fn();
    const unsubscribe = total.onChange(listener);

    expect(Object.isFrozen(total)).toBe(true);
    expect(total.get()).toBe(12);

    price.set(5);
    quantity.set(2);
    unsubscribe();
    price.set(10);

    expect(listener.mock.calls).toEqual([[15], [10]]);
    expect(total.get()).toBe(20);
  });

  it('publishes only distinct derived values using Object.is equality', () => {
    const count = createObservableValue(1);
    const parity = createComputedValue([count], () => count.get() % 2);
    const listener = vi.fn();
    parity.onChange(listener);

    count.set(3);
    count.set(4);
    count.set(6);

    expect(listener.mock.calls).toEqual([[0]]);
  });

  it('publishes derived changes in order when a listener updates a second dependency', () => {
    const first = createObservableValue(0);
    const second = createObservableValue(0);
    const total = createComputedValue([first, second], () => first.get() + second.get());
    const received: number[] = [];

    total.onChange((value) => {
      if (value === 1) {
        second.set(2);
      }
    });
    total.onChange((value) => received.push(value));

    first.set(1);

    expect(received).toEqual([1, 3]);
    expect(total.get()).toBe(3);
  });

  it('observes dependencies only while the computed value has listeners', () => {
    const count = createObservableValue(1);
    const derive = vi.fn(() => count.get() * 2);
    const doubled = createComputedValue([count], derive);

    expect(derive).not.toHaveBeenCalled();
    expect(doubled.get()).toBe(2);
    expect(derive).toHaveBeenCalledTimes(1);

    const firstUnsubscribe = doubled.onChange(() => undefined);
    const secondUnsubscribe = doubled.onChange(() => undefined);
    expect(derive).toHaveBeenCalledTimes(2);

    count.set(2);
    expect(derive).toHaveBeenCalledTimes(3);
    expect(doubled.get()).toBe(4);
    expect(derive).toHaveBeenCalledTimes(3);

    firstUnsubscribe();
    secondUnsubscribe();
    count.set(3);
    expect(derive).toHaveBeenCalledTimes(3);
    expect(doubled.get()).toBe(6);
    expect(derive).toHaveBeenCalledTimes(4);
  });

  it('skips an in-flight dependency callback after its last computed listener unsubscribes', () => {
    const count = createObservableValue(1);
    const derive = vi.fn(() => count.get() * 2);
    const doubled = createComputedValue([count], derive);
    const releaseFirst = count.onChange(() => releaseComputed());
    const releaseComputed = doubled.onChange(() => undefined);
    derive.mockClear();

    count.set(2);

    expect(derive).not.toHaveBeenCalled();
    expect(doubled.get()).toBe(4);
    releaseFirst();
  });

  it('initializes the cached value after dependencies have finished subscribing', () => {
    const value = createObservableValue(1);
    const dependency = {
      get: value.get,
      onChange: (listener: (next: number) => void) => {
        value.set(2);

        return value.onChange(listener);
      },
    };
    const derived = createComputedValue([dependency], () => value.get() * 10);
    const listener = vi.fn();
    const unsubscribe = derived.onChange(listener);

    expect(derived.get()).toBe(20);
    expect(listener).not.toHaveBeenCalled();
    value.set(3);
    expect(listener).toHaveBeenCalledExactlyOnceWith(30);
    unsubscribe();
  });

  it('keeps the original computed listener active after a listener added during setup leaves', () => {
    const value = createObservableValue(1);
    const nestedListener = vi.fn();
    let stopNested: (() => void) | undefined;
    let addNestedListener = true;

    const dependency = {
      get: value.get,
      onChange: (listener: (next: number) => void) => {
        if (addNestedListener) {
          addNestedListener = false;
          stopNested = doubled.onChange(nestedListener);
        }

        return value.onChange(listener);
      },
    };
    const doubled = createComputedValue([dependency], () => value.get() * 2);
    const listener = vi.fn();
    const stop = doubled.onChange(listener);

    value.set(2);
    stopNested?.();
    value.set(3);
    stop();
    value.set(4);

    expect(nestedListener.mock.calls).toEqual([[4]]);
    expect(listener.mock.calls).toEqual([[4], [6]]);
  });

  it('releases dependency subscriptions and listeners after a failed initial derivation', () => {
    const value = createObservableValue(1);
    const nestedListener = vi.fn();
    const release = vi.fn();
    const failure = new Error('Initial derivation failed.');
    let stopNested: (() => void) | undefined;
    let addNestedListener = true;

    const dependency = {
      get: value.get,
      onChange: (listener: (next: number) => void) => {
        if (addNestedListener) {
          addNestedListener = false;
          stopNested = doubled.onChange(nestedListener);
        }

        const stop = value.onChange(listener);

        return () => {
          stop();
          release();
        };
      },
    };
    const derive = vi
      .fn(() => value.get() * 2)
      .mockImplementationOnce(() => {
        throw failure;
      });
    const doubled = createComputedValue([dependency], derive);
    const failedListener = vi.fn();

    expect(() => doubled.onChange(failedListener)).toThrow(failure);
    expect(release).toHaveBeenCalledOnce();
    expect(stopNested).toBeTypeOf('function');

    const listener = vi.fn();
    const stop = doubled.onChange(listener);
    value.set(2);
    stopNested?.();
    value.set(3);
    stop();

    expect(failedListener).not.toHaveBeenCalled();
    expect(nestedListener).not.toHaveBeenCalled();
    expect(listener.mock.calls).toEqual([[4], [6]]);
  });

  it('supports computed values as dependencies', () => {
    const count = createObservableValue(2);
    const doubled = createComputedValue([count], () => count.get() * 2);
    const label = createComputedValue([doubled], () => `Total: ${doubled.get()}`);
    const listener = vi.fn();
    label.onChange(listener);

    count.set(3);

    expect(label.get()).toBe('Total: 6');
    expect(listener).toHaveBeenCalledWith('Total: 6');
  });

  it('reports listener failures without losing the derived update', () => {
    const count = createObservableValue(1);
    const doubled = createComputedValue([count], () => count.get() * 2);
    const reportError = vi.fn();

    vi.stubGlobal('reportError', reportError);
    doubled.onChange(() => {
      throw new Error('observer failed');
    });

    expect(() => count.set(2)).not.toThrow();
    expect(doubled.get()).toBe(4);
    expect(reportError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'observer failed' }),
    );
  });
});
