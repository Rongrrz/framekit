import { bindTabs, createFrame, createObservableValue, createTextButton } from 'framekit';
import { expect, it } from 'vitest';

import { destroyNodesAfterEach } from '../support/node-cleanup.js';

const own = destroyNodesAfterEach();

const createTabs = () => {
  const root = own(createFrame());
  const items = ['first', 'second', 'third'].map((key) => {
    const tab = own(createTextButton({ Text: key }));
    tab.Parent = root;

    return { key, tab, panel: own(createFrame()) };
  });
  const selection = createObservableValue('first');

  return { root, items, selection };
};

it('connects existing tabs and panels and uses caller selection without replacing content', () => {
  const { root, items, selection } = createTabs();
  bindTabs(root, items, { selection });
  const first = items[0]!;
  const second = items[1]!;
  expect(first.tab.ClassName).toBe('TextButton');
  expect(first.panel.ClassName).toBe('Frame');
  expect(first.tab.unsafeElement.getAttribute('aria-controls')).toBe(first.panel.unsafeElement.id);
  expect(first.panel.unsafeElement.getAttribute('aria-labelledby')).toBe(
    first.tab.unsafeElement.id,
  );
  expect(first.panel.Visible).toBe(true);
  expect(second.panel.Visible).toBe(false);
  second.tab.unsafeElement.click();
  expect(selection.get()).toBe('second');
  expect(first.panel.Visible).toBe(false);
  selection.set('third');
  expect(items[2]!.panel.Visible).toBe(true);
  expect(second.tab.unsafeElement.tabIndex).toBe(-1);
});

it('wraps arrows past disabled tabs and only handles the configured axis', () => {
  const { root, items, selection } = createTabs();
  items[1]!.tab.Disabled = true;
  bindTabs(root, items, { selection, orientation: 'Vertical' });
  const press = (index: number, key: string): void => {
    items[index]!.tab.unsafeElement.dispatchEvent(
      new KeyboardEvent('keydown', { key, cancelable: true }),
    );
  };

  press(0, 'ArrowRight');
  expect(selection.get()).toBe('first');
  press(0, 'ArrowDown');
  expect(selection.get()).toBe('third');
  press(2, 'ArrowDown');
  expect(selection.get()).toBe('first');
  press(0, 'End');
  expect(selection.get()).toBe('third');
  items[2]!.tab.Disabled = true;
  expect(items[0]!.tab.unsafeElement.tabIndex).toBe(0);
});

it('keeps the tabs, panels, and selection source supplied at bind time', () => {
  const { root, items, selection } = createTabs();
  const options = { selection };
  const second = items[1]!;
  const original = { ...second };
  original.panel.Visible = false;
  const dispose = bindTabs(root, items, options);

  const replacementSource = createObservableValue('third');
  options.selection = replacementSource;
  second.key = 'replacement';
  second.tab = own(createTextButton());
  second.panel = own(createFrame({ Visible: false }));
  original.tab.unsafeElement.click();

  expect(selection.get()).toBe('second');
  expect(replacementSource.get()).toBe('third');
  expect(original.panel.Visible).toBe(true);
  expect(second.panel.Visible).toBe(false);

  dispose();
  expect(original.tab.unsafeElement.hasAttribute('role')).toBe(false);
  expect(original.panel.Visible).toBe(false);
});

it('selects number keys consistently when a key is NaN', () => {
  const { root, items } = createTabs();
  const first = { ...items[0]!, key: 1 };
  const second = { ...items[1]!, key: NaN };
  const selection = createObservableValue(1);
  bindTabs(root, [first, second], { selection });

  second.tab.unsafeElement.click();

  expect(selection.get()).toBeNaN();
  expect(first.panel.Visible).toBe(false);
  expect(second.panel.Visible).toBe(true);
});

it('restores attributes and original visibility and releases the whole binding on part destruction', () => {
  const { root, items, selection } = createTabs();
  const first = items[0]!;
  first.tab.unsafeElement.id = 'caller-tab';
  first.panel.Visible = false;
  const dispose = bindTabs(root, items, { selection });
  items[2]!.panel.destroy();
  dispose();
  selection.set('second');
  expect(root.unsafeElement.hasAttribute('role')).toBe(false);
  expect(first.tab.unsafeElement.id).toBe('caller-tab');
  expect(first.panel.unsafeElement.id).toBe('');
  expect(first.panel.Visible).toBe(false);
  expect(items[1]!.panel.Visible).toBe(true);
  expect(items[1]!.tab.isDestroyed()).toBe(false);
});

it('rejects duplicate keys, unknown selection, and nested panels before changing semantics', () => {
  const { root, items, selection } = createTabs();
  expect(() => bindTabs(root, [items[0]!, items[0]!], { selection })).toThrow();
  selection.set('missing');
  expect(() => bindTabs(root, items, { selection })).toThrow(/selection/);
  selection.set('first');
  items[1]!.panel.Parent = items[0]!.panel;
  expect(() => bindTabs(root, items, { selection })).toThrow(/panels/);
  expect(root.unsafeElement.hasAttribute('role')).toBe(false);
  expect(items[0]!.panel.unsafeElement.id).toBe('');
});

it('honors selection changes made synchronously by panel property observers', () => {
  const { root, items, selection } = createTabs();
  document.body.append(root.unsafeElement);
  bindTabs(root, items, { selection });
  items[0]!.panel.onPropertyChanged('Visible', (visible) => {
    if (!visible) {
      selection.set('third');
    }
  });
  const firstTab = items[0]!.tab.unsafeElement;
  firstTab.focus();
  firstTab.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true }));

  expect(selection.get()).toBe('third');
  expect(document.activeElement).toBe(items[2]!.tab.unsafeElement);
  expect(items.map(({ panel }) => panel.Visible)).toEqual([false, false, true]);
  expect(items.map(({ tab }) => tab.unsafeElement.getAttribute('aria-selected'))).toEqual([
    'false',
    'false',
    'true',
  ]);
});

it.each(['programmatic selection', 'arrow navigation'] as const)(
  'preserves focus moved by a panel observer during %s',
  (interaction) => {
    const { root, items, selection } = createTabs();
    const outside = own(createTextButton({ Text: 'Outside tabs' }));
    const [first, second] = items;
    document.body.append(root.unsafeElement, outside.unsafeElement);
    bindTabs(root, items, { selection });
    first!.panel.onPropertyChanged('Visible', (visible) => {
      if (!visible) {
        outside.focus();
      }
    });

    first!.tab.focus();

    if (interaction === 'programmatic selection') {
      selection.set('second');
    } else {
      first!.tab.unsafeElement.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true }),
      );
    }

    expect(second!.panel.Visible).toBe(true);
    expect(second!.tab.unsafeElement.tabIndex).toBe(0);
    expect(document.activeElement).toBe(outside.unsafeElement);
  },
);

it('keeps one tab stop when a panel observer disables the selected tab', () => {
  const { root, items, selection } = createTabs();
  bindTabs(root, items, { selection });
  const first = items[0]!;
  const selected = items[2]!;

  first.panel.onPropertyChanged('Visible', (visible) => {
    if (!visible) {
      selected.tab.Disabled = true;
    }
  });

  selection.set(selected.key);

  expect(selected.panel.Visible).toBe(true);
  expect(items.map(({ tab }) => tab.unsafeElement.tabIndex)).toEqual([0, -1, -1]);
});

it('restores tab relationships and removes handlers if selection subscription fails', () => {
  const { root, items, selection } = createTabs();
  const source = {
    ...selection,
    onChange: () => {
      throw new Error('Subscription failed.');
    },
  };

  expect(() => bindTabs(root, items, { selection: source })).toThrow('Subscription failed.');
  items[1]!.tab.unsafeElement.click();

  expect(selection.get()).toBe('first');
  expect(root.unsafeElement.hasAttribute('role')).toBe(false);
  expect(items[0]!.tab.unsafeElement.hasAttribute('aria-controls')).toBe(false);
  expect(items[0]!.panel.unsafeElement.id).toBe('');
});
