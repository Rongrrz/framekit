import {
  bindVirtualList,
  createObservableValue,
  createScrollingFrame,
  createTextLabel,
  udim2FromOffset,
  vector2,
} from 'framekit';
import { expect, it, vi } from 'vitest';

import { setupAnimationClock } from '../support/animation-clock.js';
import { installResizeObserver } from '../support/resize-observer.js';

const clock = setupAnimationClock();

it('restores caller state when observation cannot start', () => {
  const viewport = createScrollingFrame({
    ScrollingDirection: 'X',
    CanvasSize: udim2FromOffset(300, 200),
  });
  viewport.unsafeElement.setAttribute('role', 'region');
  viewport.unsafeElement.style.setProperty('overflow-anchor', 'auto', 'important');
  vi.stubGlobal('ResizeObserver', undefined);

  expect(() =>
    bindVirtualList(viewport, createObservableValue([1]), {
      itemHeight: 32,
      key: (id) => id,
      selection: createObservableValue<string | number | undefined>(undefined),
      create: () => createTextLabel(),
    }),
  ).toThrow(/ResizeObserver/);

  expect(viewport.getChildren()).toEqual([]);
  expect(viewport.ScrollingDirection).toBe('X');
  expect(viewport.CanvasSize).toEqual(udim2FromOffset(300, 200));
  expect(viewport.unsafeElement.getAttribute('role')).toBe('region');
  expect(viewport.unsafeElement.style.getPropertyValue('overflow-anchor')).toBe('auto');
  expect(viewport.unsafeElement.style.getPropertyPriority('overflow-anchor')).toBe('important');
  viewport.destroy();
});

it('disconnects the observer and restores the viewport when observing it fails', () => {
  const viewport = createScrollingFrame({ ScrollingDirection: 'X' });
  const failure = new Error('Viewport observation failed');
  const disconnect = vi.fn();
  vi.stubGlobal(
    'ResizeObserver',
    class {
      public disconnect = disconnect;

      public observe(): void {
        throw failure;
      }
    },
  );

  expect(() =>
    bindVirtualList(viewport, createObservableValue([1]), {
      itemHeight: 32,
      key: (id) => id,
      selection: createObservableValue<string | number | undefined>(undefined),
      create: () => createTextLabel(),
    }),
  ).toThrow(failure);

  expect(disconnect).toHaveBeenCalledOnce();
  expect(viewport.getChildren()).toEqual([]);
  expect(viewport.ScrollingDirection).toBe('X');
  expect(viewport.unsafeElement.hasAttribute('role')).toBe(false);
  viewport.destroy();
});

it.each(['viewport configuration', 'row creation', 'selection subscription'])(
  'stops setting up the list when %s destroys the viewport',
  (stage) => {
    const viewport = createScrollingFrame({ ScrollingDirection: 'X' });
    document.body.append(viewport.unsafeElement);
    const source = createObservableValue<readonly number[]>([1]);
    const selection = createObservableValue<string | number | undefined>(1);
    const stopSelection = vi.fn();
    const create = vi.fn(() => {
      const row = createTextLabel();

      if (stage === 'row creation') {
        viewport.destroy();
      }

      return row;
    });

    if (stage === 'viewport configuration') {
      viewport.onPropertyChanged('ScrollingDirection', () => viewport.destroy());
    }

    const list = bindVirtualList(viewport, source, {
      itemHeight: 32,
      key: (id) => id,
      selection:
        stage === 'selection subscription'
          ? {
              ...selection,
              onChange: () => {
                viewport.destroy();

                return stopSelection;
              },
            }
          : selection,
      create,
    });

    source.set([2]);
    expect(viewport.isDestroyed()).toBe(true);
    expect(viewport.unsafeElement.isConnected).toBe(false);
    expect(viewport.unsafeElement.hasAttribute('role')).toBe(false);
    expect(viewport.unsafeElement.hasAttribute('aria-activedescendant')).toBe(false);
    expect(create).toHaveBeenCalledTimes(stage === 'viewport configuration' ? 0 : 1);
    expect(create.mock.results.every(({ value }) => value.isDestroyed())).toBe(true);
    expect(stopSelection).toHaveBeenCalledTimes(stage === 'selection subscription' ? 1 : 0);
    expect(() => list.dispose()).not.toThrow();
  },
);

it('restores the viewport and releases every row even when a row cleanup fails', () => {
  const viewport = createScrollingFrame({ ScrollingDirection: 'X' });
  const destroyed = vi.fn();
  const failure = new Error('row cleanup failed');

  const list = bindVirtualList(viewport, createObservableValue([1, 2]), {
    itemHeight: 32,
    key: (id) => id,
    selection: createObservableValue<string | number | undefined>(undefined),
    create: (id) => {
      const row = createTextLabel();
      row.onDestroy(() => {
        destroyed(id);

        if (id === 1) {
          throw failure;
        }
      });

      return row;
    },
  });

  expect(() => list.dispose()).toThrow(failure);
  expect(destroyed.mock.calls).toEqual([[1], [2]]);
  expect(viewport.getChildren()).toEqual([]);
  expect(viewport.ScrollingDirection).toBe('X');
  expect(viewport.unsafeElement.hasAttribute('role')).toBe(false);
  expect(viewport.unsafeElement.style.getPropertyValue('overflow-anchor')).toBe('');
  expect(() => list.dispose()).not.toThrow();
  viewport.destroy();
});

it('keeps the caller’s active descendant when a row update disposes the binding', () => {
  const viewport = createScrollingFrame();
  const source = createObservableValue([1]);
  viewport.unsafeElement.setAttribute('aria-activedescendant', 'caller-option');

  const list = bindVirtualList(viewport, source, {
    itemHeight: 32,
    key: (id) => id,
    selection: createObservableValue<string | number | undefined>(1),
    create: (id) => createTextLabel({ Text: String(id) }),
    update: (_row, id) => {
      if (id === 2) {
        list.dispose();
      }
    },
  });

  source.set([2]);

  expect(viewport.getChildren()).toEqual([]);
  expect(viewport.unsafeElement.getAttribute('aria-activedescendant')).toBe('caller-option');
  viewport.destroy();
});

it('publishes a new active descendant only after its option is mounted', () => {
  const viewport = createScrollingFrame();
  const source = createObservableValue([1]);
  const selection = createObservableValue<string | number | undefined>(undefined);
  const activeDescendantDuringUpdate = vi.fn();

  bindVirtualList(viewport, source, {
    itemHeight: 32,
    key: (id) => id,
    selection,
    create: (id) => createTextLabel({ Text: String(id) }),
    update: (_row, id) => {
      if (id === 2) {
        selection.set(id);
        activeDescendantDuringUpdate(viewport.unsafeElement.getAttribute('aria-activedescendant'));
      }
    },
  });

  source.set([2]);

  const active = viewport.unsafeElement.querySelector('[aria-selected="true"]');
  expect(activeDescendantDuringUpdate).toHaveBeenCalledExactlyOnceWith(null);
  expect(active?.textContent).toBe('2');
  expect(viewport.unsafeElement.getAttribute('aria-activedescendant')).toBe(active?.id);
  viewport.destroy();
});

it('mounts a bounded window and releases views and subscriptions on disposal', () => {
  const viewport = createScrollingFrame();
  Object.defineProperty(viewport.unsafeElement, 'clientHeight', { value: 160 });

  const source = createObservableValue<readonly number[]>(
    Array.from({ length: 10_000 }, (_, index) => index),
  );

  const selection = createObservableValue<string | number | undefined>(0);
  const destroyed = vi.fn();

  const create = vi.fn(() => {
    const row = createTextLabel();
    row.onDestroy(destroyed);

    return row;
  });

  const list = bindVirtualList(viewport, source, {
    itemHeight: 32,
    key: (id) => id,
    selection,
    create,
  });

  expect(create.mock.calls.length).toBeLessThanOrEqual(9);

  const mounted = create.mock.calls.length;
  list.dispose();
  list.dispose();
  expect(destroyed).toHaveBeenCalledTimes(mounted);
  expect(viewport.getChildren()).toEqual([]);
  source.set([1, 2]);
  expect(create).toHaveBeenCalledTimes(mounted);
  expect(viewport.unsafeElement.hasAttribute('role')).toBe(false);
  viewport.destroy();
});

it('keeps rendering and input bound to the original selection source', () => {
  const viewport = createScrollingFrame();
  const selection = createObservableValue<string | number | undefined>(1);
  const options = {
    itemHeight: 32,
    key: (id: number) => id,
    selection,
    create: (id: number) => createTextLabel({ Text: String(id) }),
  };
  bindVirtualList(viewport, createObservableValue([1, 2]), options);

  options.selection = createObservableValue<string | number | undefined>(1);
  const rows = viewport.unsafeElement.querySelectorAll<HTMLElement>('[role="option"]');
  const second = rows[1]!;
  second.click();

  expect(selection.get()).toBe(2);
  expect(options.selection.get()).toBe(1);
  expect(second.getAttribute('aria-selected')).toBe('true');
  expect(viewport.unsafeElement.getAttribute('aria-activedescendant')).toBe(second.id);
  viewport.destroy();
});

it('marks the active option selected when the key is NaN', () => {
  const viewport = createScrollingFrame();
  bindVirtualList(viewport, createObservableValue([NaN, 2]), {
    itemHeight: 32,
    key: (id) => id,
    selection: createObservableValue<string | number | undefined>(NaN),
    create: () => createTextLabel(),
  });

  const option = viewport.unsafeElement.querySelector<HTMLElement>('[role="option"]')!;
  expect(viewport.unsafeElement.getAttribute('aria-activedescendant')).toBe(option.id);
  expect(option.getAttribute('aria-selected')).toBe('true');
  viewport.destroy();
});

it('keeps the active descendant ID unique when the host already uses a generated name', () => {
  const viewport = createScrollingFrame();
  const source = createObservableValue<readonly number[]>([1]);
  const selection = createObservableValue<string | number | undefined>(1);
  document.body.append(viewport.unsafeElement);
  bindVirtualList(viewport, source, {
    itemHeight: 32,
    key: (id) => id,
    selection,
    create: () => createTextLabel(),
  });
  const initialId = viewport.unsafeElement.getAttribute('aria-activedescendant')!;
  const unrelated = document.createElement('div');
  unrelated.id = initialId.replace(/\d+$/, (suffix) => String(Number(suffix) + 1));
  document.body.prepend(unrelated);

  source.set([2]);

  const activeId = viewport.unsafeElement.getAttribute('aria-activedescendant')!;
  expect(activeId).not.toBe(unrelated.id);
  expect(document.getElementById(activeId)).toBe(
    viewport.unsafeElement.querySelector('[role="option"]'),
  );
  viewport.destroy();
});

it('rejects duplicate authored IDs among rows created in the same update', () => {
  const viewport = createScrollingFrame();
  const rows = [createTextLabel(), createTextLabel()];

  for (const row of rows) {
    row.unsafeElement.id = 'shared-option';
  }

  expect(() =>
    bindVirtualList(viewport, createObservableValue([0, 1]), {
      itemHeight: 32,
      key: (index) => index,
      selection: createObservableValue<string | number | undefined>(0),
      create: (index) => rows[index]!,
    }),
  ).toThrow(/unique.*id/i);
  expect(viewport.unsafeElement.hasAttribute('aria-activedescendant')).toBe(false);
  expect(rows.every((row) => row.isDestroyed())).toBe(true);
  viewport.destroy();
});

it('rejects invalid geometry and duplicate keys without retaining a subtree', () => {
  const viewport = createScrollingFrame();
  const source = createObservableValue([1, 1]);

  const options = {
    key: (id: number) => id,
    selection: createObservableValue<string | number | undefined>(undefined),
    create: () => createTextLabel(),
  };

  expect(() => bindVirtualList(viewport, source, { ...options, itemHeight: 0 })).toThrow();
  expect(() => bindVirtualList(viewport, source, { ...options, itemHeight: 32 })).toThrow(
    /unique keys/,
  );
  expect(viewport.getChildren()).toEqual([]);
  viewport.destroy();
});

it('preserves surviving scroll and selection neighbors when several earlier items are deleted', () => {
  const viewport = createScrollingFrame();
  Object.defineProperty(viewport.unsafeElement, 'clientHeight', { value: 160 });

  const source = createObservableValue(Array.from({ length: 100 }, (_, index) => index));
  const selection = createObservableValue<string | number | undefined>(90);

  const list = bindVirtualList(viewport, source, {
    itemHeight: 32,
    key: (id) => id,
    selection,
    create: () => createTextLabel(),
  });

  viewport.unsafeElement.scrollTop = 327; // Item 10 with a seven-pixel offset.
  source.set(source.get().filter((id) => id !== 0 && id !== 10 && id !== 90));
  expect(viewport.unsafeElement.scrollTop).toBe(295); // Surviving item 11 is now at index 9.
  expect(selection.get()).toBe(91);
  list.dispose();
  viewport.destroy();
});

it('keeps mounted rows and selection on the latest source after a nested change', () => {
  const viewport = createScrollingFrame();
  const source = createObservableValue<readonly number[]>([1]);
  const selection = createObservableValue<string | number | undefined>(1);
  source.onChange(([first]) => {
    if (first === 2) {
      source.set([3]);
    }
  });
  bindVirtualList(viewport, source, {
    itemHeight: 32,
    key: (id) => id,
    selection,
    create: (id) => createTextLabel({ Text: String(id) }),
  });

  source.set([2]);

  expect(viewport.unsafeElement.querySelector('[role="option"]')?.textContent).toBe('3');
  expect(selection.get()).toBe(3);
  viewport.destroy();
});

it('preserves valid selection when a canvas observer replaces the rows during reconciliation', () => {
  const viewport = createScrollingFrame();
  const source = createObservableValue<readonly number[]>([1, 2]);
  const selection = createObservableValue<string | number | undefined>(1);
  bindVirtualList(viewport, source, {
    itemHeight: 32,
    key: (id) => id,
    selection,
    create: (id) => createTextLabel({ Text: String(id) }),
  });
  viewport.onPropertyChanged('CanvasSize', () => {
    if (source.get()[0] === 2) {
      source.set([3, 4]);
      selection.set(4);
    }
  });

  source.set([2]);

  const selected = viewport.unsafeElement.querySelector('[aria-selected="true"]');
  expect(selected?.textContent).toBe('4');
  expect(selection.get()).toBe(4);
  expect(viewport.CanvasSize.Y.Offset).toBe(64);
  viewport.destroy();
});

it('applies the latest items when a key callback queues a new collection', () => {
  const viewport = createScrollingFrame();
  const source = createObservableValue<readonly number[]>([1]);
  bindVirtualList(viewport, source, {
    itemHeight: 32,
    key: (id) => {
      if (id === 2) {
        source.set([3, 4]);
      }

      return id;
    },
    selection: createObservableValue<string | number | undefined>(undefined),
    create: (id) => createTextLabel({ Text: String(id) }),
  });

  source.set([2]);

  expect(
    Array.from(
      viewport.unsafeElement.querySelectorAll('[role="option"]'),
      (row) => row.textContent,
    ),
  ).toEqual(['3', '4']);
  expect(viewport.CanvasSize.Y.Offset).toBe(64);
  viewport.destroy();
});

it('rejects caller-owned rows without mutating or destroying them', () => {
  const viewport = createScrollingFrame();
  const parent = createScrollingFrame();
  const row = createTextLabel();
  row.Parent = parent;
  expect(() =>
    bindVirtualList(viewport, createObservableValue([1]), {
      itemHeight: 32,
      key: (id) => id,
      selection: createObservableValue<string | number | undefined>(undefined),
      create: () => row,
    }),
  ).toThrow(/unique, live, unattached/);
  expect(row.Parent).toBe(parent);
  expect(row.isDestroyed()).toBe(false);
  expect(row.unsafeElement.hasAttribute('role')).toBe(false);
  expect(viewport.getChildren()).toEqual([]);
  viewport.destroy();
  parent.destroy();
});

it('releases an unattached row returned after its factory destroys the viewport', () => {
  const viewport = createScrollingFrame();
  const source = createObservableValue<readonly number[]>([1]);
  const row = createTextLabel();
  const list = bindVirtualList(viewport, source, {
    itemHeight: 32,
    key: (id) => id,
    selection: createObservableValue<string | number | undefined>(undefined),
    create: (id) => {
      if (id === 2) {
        viewport.destroy();

        return row;
      }

      return createTextLabel();
    },
  });

  source.set([2]);

  expect(row.isDestroyed()).toBe(true);
  expect(row.unsafeElement.hasAttribute('role')).toBe(false);
  expect(viewport.unsafeElement.hasAttribute('role')).toBe(false);
  expect(() => list.dispose()).not.toThrow();
});

it('accepts measured-row estimates and preserves caller height and automatic sizing', () => {
  const viewport = createScrollingFrame();
  Object.defineProperty(viewport.unsafeElement, 'clientHeight', { value: 160 });

  const row = createTextLabel({ AutomaticSize: 'Y' });

  const binding = bindVirtualList(viewport, createObservableValue([1]), {
    itemHeight: { estimate: 48 },
    key: (id) => id,
    selection: createObservableValue<string | number | undefined>(undefined),
    create: () => row,
  });

  expect(row.AutomaticSize).toBe('Y');
  expect(row.Size.X.Scale).toBe(1);
  expect(viewport.CanvasSize.Y.Offset).toBe(48);
  expect(viewport.unsafeElement.style.getPropertyValue('overflow-anchor')).toBe('none');
  binding.dispose();
  expect(viewport.unsafeElement.style.getPropertyValue('overflow-anchor')).toBe('');
  viewport.destroy();
});

it('rejects invalid measured estimates before changing the viewport', () => {
  const viewport = createScrollingFrame();

  for (const estimate of [0, -1, NaN, Infinity]) {
    expect(() =>
      bindVirtualList(viewport, createObservableValue([1]), {
        itemHeight: { estimate },
        key: (id) => id,
        selection: createObservableValue<string | number | undefined>(undefined),
        create: () => createTextLabel(),
      }),
    ).toThrow();
  }

  expect(viewport.getChildren()).toEqual([]);
  expect(viewport.unsafeElement.hasAttribute('role')).toBe(false);
  viewport.destroy();
});

it('preserves fractional scroll offsets when earlier rows are inserted', () => {
  const viewport = createScrollingFrame();
  Object.defineProperty(viewport.unsafeElement, 'clientHeight', { value: 160 });

  const source = createObservableValue(Array.from({ length: 100 }, (_, id) => id));

  const binding = bindVirtualList(viewport, source, {
    itemHeight: 32,
    key: (id) => id,
    selection: createObservableValue<string | number | undefined>(undefined),
    create: () => createTextLabel(),
  });

  viewport.unsafeElement.scrollTop = 31.5;
  source.set([-1, ...source.get()]);
  expect(viewport.unsafeElement.scrollTop).toBe(63.5);
  binding.dispose();
  viewport.destroy();
});

it('keeps an estimated keyboard jump visible when its first measurements also resize the viewport', () => {
  const resize = installResizeObserver();
  const viewport = createScrollingFrame();
  let width = 0;
  Object.defineProperties(viewport.unsafeElement, {
    clientWidth: { get: () => width },
    clientHeight: { value: 180 },
  });

  const list = bindVirtualList(
    viewport,
    createObservableValue(Array.from({ length: 1000 }, (_, id) => id)),
    {
      itemHeight: { estimate: 48 },
      overscan: 3,
      key: (id) => id,
      selection: createObservableValue<string | number | undefined>(0),
      create: () => {
        const row = createTextLabel();
        Object.defineProperty(row.unsafeElement, 'offsetHeight', { value: 96 });

        return row;
      },
    },
  );

  viewport.unsafeElement.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'End', cancelable: true }),
  );
  width = 320;
  resize();
  clock.advance();

  const selected = viewport.unsafeElement.querySelector<HTMLElement>('[aria-selected="true"]')!;
  const top = parseFloat(selected.style.top);
  expect(top).toBeGreaterThanOrEqual(viewport.unsafeElement.scrollTop);
  expect(top + 96).toBeLessThanOrEqual(viewport.unsafeElement.scrollTop + 180);
  list.dispose();
  viewport.destroy();
});

it.each(['remove the destination', 'select a different row'])(
  'honors canvas observers that %s during a keyboard jump',
  (action) => {
    const viewport = createScrollingFrame();
    Object.defineProperty(viewport.unsafeElement, 'clientHeight', { value: 160 });
    const source = createObservableValue(Array.from({ length: 12 }, (_, id) => id));
    const selection = createObservableValue<string | number | undefined>(0);
    bindVirtualList(viewport, source, {
      itemHeight: 32,
      key: (id) => id,
      selection,
      create: () => createTextLabel(),
    });
    const stop = viewport.onPropertyChanged('CanvasPosition', () => {
      stop();

      if (action === 'remove the destination') {
        source.update((rows) => rows.slice(0, -1));
      } else {
        selection.set(1);
      }
    });

    viewport.unsafeElement.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'End', cancelable: true }),
    );

    expect(selection.get()).toBe(action === 'remove the destination' ? 0 : 1);
    viewport.destroy();
  },
);

it('keeps a synchronous canvas override after a measured keyboard jump', () => {
  const resize = installResizeObserver();
  const viewport = createScrollingFrame();
  Object.defineProperty(viewport.unsafeElement, 'clientHeight', { value: 160 });
  const source = createObservableValue(Array.from({ length: 12 }, (_, id) => id));
  bindVirtualList(viewport, source, {
    itemHeight: { estimate: 32 },
    key: (id) => id,
    selection: createObservableValue<string | number | undefined>(0),
    create: () => createTextLabel(),
  });
  const stop = viewport.onPropertyChanged('CanvasPosition', () => {
    stop();
    viewport.CanvasPosition = vector2(0, 0);
  });

  viewport.unsafeElement.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'End', cancelable: true }),
  );
  expect(viewport.CanvasPosition.Y).toBe(0);
  resize();
  clock.advance();

  expect(viewport.CanvasPosition.Y).toBe(0);
  viewport.destroy();
});
