import { createFrame, createTextButton, createUIListLayout } from 'framekit';
import { expect, it, vi } from 'vitest';

it('reorders the exact hierarchy and rejects missing, duplicate, or foreign children', () => {
  const parent = createFrame();

  const children = Array.from({ length: 3 }, (_, index) =>
    createTextButton({ Name: String(index) }),
  );

  children.forEach((child) => {
    child.Parent = parent;
  });
  parent.reorderChildren([...children].reverse());
  expect(parent.getChildren()).toEqual([...children].reverse());
  expect([...parent.unsafeElement.children]).toEqual(
    [...children].reverse().map((child) => child.unsafeElement),
  );
  expect(() => parent.reorderChildren(children.slice(1))).toThrow(/exactly once/);
  expect(() => parent.reorderChildren([children[0]!, children[0]!, children[2]!])).toThrow(
    /exactly once/,
  );

  const foreign = createFrame();
  expect(() => parent.reorderChildren([children[0]!, foreign, children[2]!])).toThrow(
    /exactly once/,
  );
  expect(parent.getChildren()).toEqual([...children].reverse());
  parent.destroy();
  foreign.destroy();
});

it('aligns DOM and visual layout order while preserving explicit hierarchy order', () => {
  const parent = createFrame();
  const first = createTextButton({ LayoutOrder: 2 });
  const second = createTextButton({ LayoutOrder: 1 });
  first.Parent = parent;
  second.Parent = parent;

  const layout = createUIListLayout();
  layout.Parent = parent;
  expect(parent.getChildren()).toEqual([first, second, layout]);
  expect([...parent.unsafeElement.children]).toEqual([second.unsafeElement, first.unsafeElement]);
  first.LayoutOrder = 0;
  expect([...parent.unsafeElement.children]).toEqual([first.unsafeElement, second.unsafeElement]);
  first.LayoutOrder = 3;
  layout.destroy();
  expect([...parent.unsafeElement.children]).toEqual([first.unsafeElement, second.unsafeElement]);
  parent.destroy();
});

it('restores the previous order when DOM placement fails partway through a reorder', () => {
  const parent = createFrame();
  const children = [createFrame(), createFrame(), createFrame()];

  for (const child of children) {
    child.Parent = parent;
  }

  const insertBefore = parent.unsafeElement.insertBefore.bind(parent.unsafeElement);
  const placement = vi.spyOn(parent.unsafeElement, 'insertBefore');
  placement.mockImplementationOnce(insertBefore).mockImplementationOnce(() => {
    throw new Error('DOM placement failed');
  });

  expect(() => parent.reorderChildren([...children].reverse())).toThrow(/DOM placement failed/);
  expect(parent.getChildren()).toEqual(children);
  expect([...parent.unsafeElement.children]).toEqual(children.map((child) => child.unsafeElement));
  parent.destroy();
});

it('preserves a child destroyed during DOM placement when the outer reorder fails', () => {
  const parent = createFrame();
  const [first, removed, last] = [createFrame(), createFrame(), createFrame()] as const;

  for (const child of [first, removed, last]) {
    child.Parent = parent;
  }

  vi.spyOn(parent.unsafeElement, 'insertBefore').mockImplementationOnce(() => {
    removed.destroy();

    throw new Error('DOM placement failed');
  });

  expect(() => parent.reorderChildren([last, removed, first])).toThrow(/DOM placement failed/);
  expect(removed.isDestroyed()).toBe(true);
  expect(parent.getChildren()).toEqual([last, first]);
  expect([...parent.unsafeElement.children]).toEqual([last.unsafeElement, first.unsafeElement]);
  parent.destroy();
});

it('preserves tree ownership through deterministic sequences of moves and reorders', () => {
  const root = createFrame();
  const parents = [createFrame(), createFrame()];
  parents.forEach((parent) => {
    parent.Parent = root;
  });

  const nodes = Array.from({ length: 12 }, () => createFrame());
  nodes.forEach((node) => {
    node.Parent = parents[0]!;
  });

  for (let step = 0; step < 100; step += 1) {
    nodes[(step * 7) % nodes.length]!.Parent = parents[step % 2]!;

    const parent = parents[step % 2]!;
    parent.reorderChildren([...parent.getChildren()].reverse());

    for (const candidate of parents) {
      for (const child of candidate.getChildren()) {
        expect(child.Parent).toBe(candidate);
      }

      expect(candidate.unsafeElement.childElementCount).toBe(candidate.getChildren().length);
    }

    expect(new Set(root.getDescendants()).size).toBe(nodes.length + parents.length);
  }

  root.destroy();
});
