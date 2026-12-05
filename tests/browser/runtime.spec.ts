import { expect, openFrameKit, test } from './fixtures.js';

test.beforeEach(async ({ page }) => {
  await openFrameKit(page);
});

test('prepared Frame defaults remain independent through layout, updates, and destruction', async ({
  page,
}) => {
  const result = await page.evaluate(() => {
    const { createScreenGui, createFrame, createUIGridLayout, udim2FromOffset } = window.framekit;
    const gui = createScreenGui();
    const parent = createFrame({ Size: udim2FromOffset(300, 200) });
    parent.Parent = gui;
    createUIGridLayout({ CellSize: udim2FromOffset(75, 30) }).Parent = parent;

    const first = createFrame({
      TagName: 'article',
      Size: udim2FromOffset(240, 80),
      Position: udim2FromOffset(20, 30),
    });

    first.Parent = parent;
    gui.mount('#root');

    const arranged = first.AbsoluteSize;
    first.Parent = gui;

    const restored = first.AbsoluteSize;
    const restoredPosition = first.AbsolutePosition;
    let calls = 0;
    first.onMouseEnter(() => {
      calls += 1;
    });
    first.unsafeElement.dispatchEvent(new MouseEvent('mouseenter'));
    first.setProperties({ Size: udim2FromOffset(400, 90), Visible: false, Rotation: 45 });
    first.destroy();
    first.unsafeElement.dispatchEvent(new MouseEvent('mouseenter'));

    const second = createFrame({ TagName: 'article' });
    second.Parent = gui;
    second.unsafeElement.dispatchEvent(new MouseEvent('mouseenter'));

    const third = createFrame({ TagName: 'article', Size: udim2FromOffset(50, 40) });
    third.Parent = gui;
    third.Size = udim2FromOffset(60, 45);

    const result = {
      arranged,
      restored,
      restoredPosition,
      calls,
      defaults: second.AbsoluteSize,
      updated: third.AbsoluteSize,
      visible: second.Visible,
      rotation: second.unsafeElement.style.rotate,
      tag: second.unsafeElement.tagName,
      separateElements: second.unsafeElement !== third.unsafeElement,
    };

    gui.destroy();

    return result;
  });

  expect(result).toEqual({
    arranged: { X: 75, Y: 30 },
    restored: { X: 240, Y: 80 },
    restoredPosition: { X: 20, Y: 30 },
    calls: 1,
    defaults: { X: 100, Y: 100 },
    updated: { X: 60, Y: 45 },
    visible: true,
    rotation: '0deg',
    tag: 'ARTICLE',
    separateElements: true,
  });
});

test('lays out real children and synchronizes native scroll position', async ({ page }) => {
  const result = await page.evaluate(() => {
    const {
      createScreenGui,
      createScrollingFrame,
      createFrame,
      createUIListLayout,
      udim2FromOffset,
    } = window.framekit;

    const gui = createScreenGui();

    const list = createScrollingFrame({
      Size: udim2FromOffset(200, 100),
      CanvasSize: udim2FromOffset(200, 500),
    });

    list.Parent = gui;
    createUIListLayout().Parent = list;

    const rows = Array.from({ length: 10 }, () => {
      const row = createFrame({ Size: udim2FromOffset(200, 50) });
      row.Parent = list;

      return row;
    });

    gui.mount('#root');
    list.unsafeElement.scrollTop = 120;
    list.unsafeElement.dispatchEvent(new Event('scroll'));

    const result = {
      height: rows[0]!.AbsoluteSize.Y,
      delta: rows[1]!.AbsolutePosition.Y - rows[0]!.AbsolutePosition.Y,
      scroll: list.CanvasPosition.Y,
    };

    gui.destroy();

    return result;
  });

  expect(result).toEqual({ height: 50, delta: 50, scroll: 120 });
});

test('writes CanvasPosition immediately when host CSS enables smooth scrolling', async ({
  page,
}) => {
  const result = await page.evaluate(() => {
    const { createScreenGui, createScrollingFrame, udim2FromOffset, vector2 } = window.framekit;
    const gui = createScreenGui();
    const viewport = createScrollingFrame({
      Size: udim2FromOffset(200, 120),
      CanvasSize: udim2FromOffset(400, 600),
    });
    viewport.Parent = gui;
    gui.mount('#root');
    const element = viewport.unsafeElement;
    element.style.scrollBehavior = 'smooth';

    viewport.CanvasPosition = vector2(40, 200);
    const first = {
      position: viewport.CanvasPosition,
      native: [element.scrollLeft, element.scrollTop],
    };

    viewport.scrollBy(vector2(10, -20));
    const next = {
      position: viewport.CanvasPosition,
      native: [element.scrollLeft, element.scrollTop],
    };
    const scrollBehavior = element.style.scrollBehavior;
    gui.destroy();

    return { first, next, scrollBehavior };
  });

  expect(result).toEqual({
    first: { position: { X: 40, Y: 200 }, native: [40, 200] },
    next: { position: { X: 50, Y: 180 }, native: [50, 180] },
    scrollBehavior: 'smooth',
  });
});

test('relative scrolling uses the native offset before its scroll event fires', async ({
  page,
}) => {
  const result = await page.evaluate(() => {
    const { createScreenGui, createScrollingFrame, udim2FromOffset, vector2 } = window.framekit;
    const gui = createScreenGui();
    const viewport = createScrollingFrame({
      Size: udim2FromOffset(200, 120),
      CanvasSize: udim2FromOffset(400, 600),
    });
    viewport.Parent = gui;
    gui.mount('#root');

    const element = viewport.unsafeElement;
    element.scrollTo({ left: 25, top: 90, behavior: 'instant' });
    viewport.scrollBy(vector2(5, 30));
    const afterScrollBy = viewport.CanvasPosition;

    element.scrollTo({ left: 75, top: 170, behavior: 'instant' });
    const key = new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true });
    element.dispatchEvent(key);

    return { afterScrollBy, afterKey: viewport.CanvasPosition, handled: key.defaultPrevented };
  });

  expect(result).toEqual({
    afterScrollBy: { X: 30, Y: 120 },
    afterKey: { X: 75, Y: 210 },
    handled: true,
  });
});

test('a scrolling frame leaves arrow keys with an editor inside its shadow root', async ({
  page,
}) => {
  await page.evaluate(() => {
    const { createScreenGui, createScrollingFrame, createTextInput, udim2FromOffset } =
      window.framekit;
    const gui = createScreenGui();
    const viewport = createScrollingFrame({
      Size: udim2FromOffset(180, 120),
      CanvasSize: udim2FromOffset(500, 120),
      ScrollingDirection: 'X',
    });
    viewport.unsafeElement.id = 'editor-scroll-host';
    viewport.Parent = gui;
    const field = createTextInput({ AccessibleLabel: 'Scroll editor', Text: 'abc' });
    field.Parent = viewport;
    const shadow = viewport.unsafeElement.attachShadow({ mode: 'open' });
    shadow.append(field.unsafeElement, document.createElement('slot'));
    gui.mount('#root');
    field.focus();
    field.unsafeElement.setSelectionRange(0, 0);
  });

  const viewport = page.locator('#editor-scroll-host');
  const field = page.getByRole('textbox', { name: 'Scroll editor' });
  await page.keyboard.press('ArrowRight');
  expect(await field.evaluate((node: HTMLInputElement) => node.selectionStart)).toBe(1);
  expect(await viewport.evaluate((node) => node.scrollLeft)).toBe(0);

  await viewport.focus();
  await page.keyboard.press('ArrowRight');
  expect(await viewport.evaluate((node) => node.scrollLeft)).toBe(40);
});

for (const sizing of ['intrinsic', 'explicit'] as const) {
  test(`uses the native horizontal range for RTL keyboard scrolling with an ${sizing} canvas`, async ({
    page,
  }) => {
    const result = await page.evaluate((sizing) => {
      const { createScreenGui, createScrollingFrame, udim2FromOffset } = window.framekit;
      const gui = createScreenGui();
      const viewport = createScrollingFrame({
        Size: udim2FromOffset(180, 100),
        AutomaticCanvasSize: sizing === 'intrinsic' ? 'X' : 'None',
        CanvasSize: udim2FromOffset(500, 100),
        ScrollingDirection: 'X',
      });
      viewport.Parent = gui;
      const element = viewport.unsafeElement;
      element.dir = 'rtl';

      if (sizing === 'intrinsic') {
        const content = document.createElement('div');
        content.style.width = '500px';
        content.style.height = '20px';
        element.append(content);
      }

      gui.mount('#root');
      viewport.focus();

      const move = (key: string): number => {
        element.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));

        return viewport.CanvasPosition.X;
      };

      const left = move('ArrowLeft');
      const nativeLeft = element.scrollLeft;
      const right = move('ArrowRight');
      gui.destroy();

      return { left, nativeLeft, right };
    }, sizing);

    expect(result).toEqual({ left: -40, nativeLeft: -40, right: 0 });
  });
}

test('direct assignments interrupt an animation in a real frame loop', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { createScreenGui, createFrame, createTween } = window.framekit;
    const gui = createScreenGui();
    const node = createFrame();
    node.Parent = gui;
    gui.mount('#root');

    const tween = createTween(node, { Duration: 1 }, { Rotation: 90 });
    tween.play();
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
    node.Rotation = 12;
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

    const result = { rotation: node.Rotation, state: tween.playbackState() };
    gui.destroy();

    return result;
  });

  expect(result).toEqual({ rotation: 12, state: 'Cancelled' });
});

test('repeated subtree lifetimes release watchers, events, animations, and DOM', async ({
  page,
}) => {
  const result = await page.evaluate(() => {
    const {
      createScreenGui,
      createFrame,
      createTextButton,
      createObservableValue,
      watchOwnedValue,
      spring,
    } = window.framekit;

    const gui = createScreenGui();
    const left = createFrame();
    const right = createFrame();
    left.Parent = gui;
    right.Parent = gui;
    gui.mount('#root');

    const value = createObservableValue(0);
    let notifications = 0;
    let clicks = 0;

    for (let index = 0; index < 100; index += 1) {
      const subtree = createFrame();
      const button = createTextButton();
      button.Parent = subtree;
      subtree.Parent = left;
      watchOwnedValue(button, value, () => {
        notifications += 1;
      });

      button.onClick(() => {
        clicks += 1;
      });
      spring(button, { Rotation: 30 });
      subtree.Parent = right;
      subtree.destroy();
      value.set(index + 1);
      button.unsafeElement.click();
    }

    const remaining = gui.unsafeElement.querySelectorAll('*').length;
    gui.destroy();

    return {
      notifications,
      clicks,
      remaining,
      roots: document.querySelector('#root')!.childElementCount,
    };
  });

  expect(result).toEqual({ notifications: 100, clicks: 0, remaining: 2, roots: 0 });
});

test('hover subscriptions remain independent and stop on disposal and destruction', async ({
  page,
}) => {
  await page.evaluate(() => {
    const { createScreenGui, createFrame, createTextButton, udim2FromOffset } = window.framekit;
    const gui = createScreenGui();
    const frame = createFrame({ Size: udim2FromOffset(100, 100) });

    const destroy = createTextButton({
      Text: 'Destroy',
      Size: udim2FromOffset(100, 40),
      Position: udim2FromOffset(0, 150),
    });

    frame.unsafeElement.id = 'hover-target';
    frame.Parent = gui;
    destroy.Parent = gui;

    let enters = 0;
    let leaves = 0;

    const stop = frame.onMouseEnter(() => {
      enters += 1;
    });

    stop();
    frame.onMouseEnter(() => {
      enters += 1;
      document.documentElement.dataset.enters = String(enters);
    });

    frame.onMouseLeave(() => {
      leaves += 1;
      document.documentElement.dataset.leaves = String(leaves);
    });

    frame.onDestroy(() => {
      frame.unsafeElement.dispatchEvent(new MouseEvent('mouseenter'));
      frame.unsafeElement.dispatchEvent(new MouseEvent('mouseleave'));
    });
    destroy.onClick(() => gui.destroy());
    gui.mount('#root');
  });
  await page.locator('#hover-target').hover();
  await expect(page.locator('html')).toHaveAttribute('data-enters', '1');
  await page.mouse.move(250, 250);
  await expect(page.locator('html')).toHaveAttribute('data-leaves', '1');
  await page.locator('#hover-target').hover();
  await expect(page.locator('html')).toHaveAttribute('data-enters', '2');
  await page.getByRole('button', { name: 'Destroy', exact: true }).click();
  await expect(page.locator('html')).toHaveAttribute('data-enters', '2');
  await expect(page.locator('html')).toHaveAttribute('data-leaves', '2');
  await expect(page.locator('#root')).toBeEmpty();
});

test('captures dragging pointers outside the element bounds', async ({ page }) => {
  await page.evaluate(() => {
    const { createScreenGui, createFrame, udim2FromOffset } = window.framekit;
    const gui = createScreenGui();
    const drag = createFrame({ Size: udim2FromOffset(100, 100) });
    drag.unsafeElement.id = 'drag';
    drag.Parent = gui;
    gui.mount('#root');
    drag.on('pointerdown', (event) => drag.setPointerCapture(event.pointerId));
    drag.on('pointermove', (event) => {
      drag.unsafeElement.dataset.lastX = String(event.clientX);
    });
    drag.on('pointerup', (event) => drag.releasePointerCapture(event.pointerId));
  });
  await page.mouse.move(20, 20);
  await page.mouse.down();
  await page.mouse.move(250, 20);
  await expect(page.locator('#drag')).toHaveAttribute('data-last-x', '250');
  await page.mouse.up();
});

test('an editor inside a drag handle keeps native pointer and arrow-key behavior', async ({
  page,
}) => {
  await page.evaluate(() => {
    const { bindDraggable, createScreenGui, createFrame, createTextInput, udim2FromOffset } =
      window.framekit;
    const gui = createScreenGui();
    const handle = createFrame({ Size: udim2FromOffset(200, 100) });
    handle.unsafeElement.id = 'editor-drag-host';
    handle.Parent = gui;
    const field = createTextInput({ AccessibleLabel: 'Drag editor', Text: 'abc' });
    field.Parent = handle;
    handle.unsafeElement.attachShadow({ mode: 'open' }).append(field.unsafeElement);
    bindDraggable(handle);
    gui.mount('#root');
  });

  const handle = page.locator('#editor-drag-host');
  const field = page.getByRole('textbox', { name: 'Drag editor' });
  const initial = await handle.boundingBox();
  await field.click();
  await expect(field).toBeFocused();
  await field.evaluate((node: HTMLInputElement) => node.setSelectionRange(0, 0));
  await page.keyboard.press('ArrowRight');
  expect(await field.evaluate((node: HTMLInputElement) => node.selectionStart)).toBe(1);
  expect(await handle.boundingBox()).toEqual(initial);

  await handle.focus();
  await page.keyboard.press('ArrowRight');
  expect((await handle.boundingBox())!.x).toBe(initial!.x + 24);
});

for (const { nativeMove, shadow } of [
  { nativeMove: true, shadow: false },
  { nativeMove: false, shadow: false },
  { nativeMove: false, shadow: true },
]) {
  test(`preserves focus and text selection through reorder and reparent in the ${shadow ? 'shadow root' : 'document'} (native move: ${nativeMove})`, async ({
    page,
  }) => {
    const result = await page.evaluate(
      ({ nativeMove, shadow }) => {
        const { createScreenGui, createFrame, createTextInput } = window.framekit;
        const gui = createScreenGui();
        const left = createFrame();
        const right = createFrame();
        left.Parent = gui;
        right.Parent = gui;

        if (!nativeMove) {
          Object.defineProperty(left.unsafeElement, 'moveBefore', { value: undefined });
          Object.defineProperty(right.unsafeElement, 'moveBefore', { value: undefined });
        }

        const first = createFrame();
        const second = createFrame();
        first.Parent = left;
        second.Parent = left;

        const input = createTextInput({ Text: 'persistent selection' });
        input.Parent = second;
        let focusRoot: Document | ShadowRoot = document;
        let mount = document.querySelector<HTMLElement>('#root')!;

        if (shadow) {
          focusRoot = mount.attachShadow({ mode: 'open' });
          mount = document.createElement('div');
          focusRoot.append(mount);
        }

        gui.mount(mount);
        input.focus();
        input.unsafeElement.setSelectionRange(2, 8, 'backward');
        left.reorderChildren([second, first]);
        second.Parent = right;

        const result = {
          focused: focusRoot.activeElement === input.unsafeElement,
          start: input.unsafeElement.selectionStart,
          end: input.unsafeElement.selectionEnd,
          direction: input.unsafeElement.selectionDirection,
          sameElement: right.unsafeElement.firstElementChild === second.unsafeElement,
        };

        gui.destroy();

        return result;
      },
      { nativeMove, shadow },
    );

    expect(result).toEqual({
      focused: true,
      start: 2,
      end: 8,
      direction: 'backward',
      sameElement: true,
    });
  });
}

test('remounting a ScreenGui preserves focus and selection in a shadow root', async ({ page }) => {
  const result = await page.evaluate(() => {
    const { createScreenGui, createTextInput } = window.framekit;
    const shadow = document.querySelector('#root')!.attachShadow({ mode: 'open' });
    const source = document.createElement('div');
    const destination = document.createElement('div');
    shadow.append(source, destination);
    Object.defineProperty(destination, 'moveBefore', { value: undefined });

    const gui = createScreenGui();
    const field = createTextInput({ Text: 'Keep the selection' });
    field.Parent = gui;
    gui.mount(source);
    field.focus();
    field.unsafeElement.setSelectionRange(2, 8, 'backward');
    let mountedDuringFocus = false;
    field.on('focus', () => (mountedDuringFocus = gui.isMounted()), { once: true });

    gui.mount(destination);

    return {
      mounted: gui.isMounted() && gui.unsafeElement.parentNode === destination,
      mountedDuringFocus,
      focused: shadow.activeElement === field.unsafeElement,
      selection: [
        field.unsafeElement.selectionStart,
        field.unsafeElement.selectionEnd,
        field.unsafeElement.selectionDirection,
      ],
    };
  });

  expect(result).toEqual({
    mounted: true,
    mountedDuringFocus: true,
    focused: true,
    selection: [2, 8, 'backward'],
  });
});

for (const operation of ['remount', 'unmount'] as const) {
  test(`keeps a newer ScreenGui mount requested by blur during ${operation}`, async ({ page }) => {
    const result = await page.evaluate((operation) => {
      const { createScreenGui, createTextInput } = window.framekit;
      const source = document.body.appendChild(document.createElement('div'));
      const destination = document.body.appendChild(document.createElement('div'));
      const latest = document.body.appendChild(document.createElement('div'));
      Object.defineProperty(destination, 'moveBefore', { value: undefined });

      const gui = createScreenGui();
      const field = createTextInput();
      field.Parent = gui;
      gui.mount(source);
      field.focus();
      field.on('blur', () => gui.mount(latest), { once: true });

      if (operation === 'remount') {
        gui.mount(destination);
      } else {
        gui.unmount();
      }

      return {
        mounted: gui.isMounted() && gui.unsafeElement.parentNode === latest,
        destinationEmpty: destination.childElementCount === 0,
      };
    }, operation);

    expect(result).toEqual({ mounted: true, destinationEmpty: true });
  });
}

test('reparents children between independent detached trees', async ({ page }) => {
  const result = await page.evaluate(() => {
    const { createFrame } = window.framekit;
    const previousParent = createFrame();
    const nextParent = createFrame();
    const child = createFrame();
    child.Parent = previousParent;

    child.Parent = nextParent;

    const result = {
      parentChanged: child.Parent === nextParent,
      domMoved: child.unsafeElement.parentElement === nextParent.unsafeElement,
      previousParentEmpty: previousParent.getChildren().length === 0,
    };

    previousParent.destroy();
    nextParent.destroy();

    return result;
  });

  expect(result).toEqual({ parentChanged: true, domMoved: true, previousParentEmpty: true });
});

for (const scenario of [
  { event: 'focus', operation: 'move' },
  { event: 'blur', operation: 'move' },
  { event: 'blur', operation: 'detach' },
] as const) {
  test(`keeps the latest parent when a ${scenario.event} callback reparents a field during a ${scenario.operation}`, async ({
    page,
  }) => {
    const result = await page.evaluate(({ event, operation }) => {
      const { createScreenGui, createFrame, createTextInput, createUIListLayout } = window.framekit;
      const gui = createScreenGui();
      const first = createFrame();
      const second = createFrame();
      const third = createFrame();

      for (const parent of [first, second, third]) {
        parent.Parent = gui;
        createUIListLayout().Parent = parent;
      }

      Object.defineProperty(second.unsafeElement, 'moveBefore', { value: undefined });
      const field = createTextInput({ Text: 'Keep me focused' });
      field.Parent = first;
      gui.mount('#root');
      field.focus();
      field.on(event, () => (field.Parent = third), { once: true });

      field.Parent = operation === 'move' ? second : undefined;

      return {
        parent: field.Parent === third,
        domParent: field.unsafeElement.parentElement === third.unsafeElement,
        keptMoveFocus: operation === 'detach' || document.activeElement === field.unsafeElement,
        position: field.unsafeElement.style.position,
        secondIsEmpty: second.unsafeElement.children.length === 0,
      };
    }, scenario);

    expect(result).toEqual({
      parent: true,
      domParent: true,
      keptMoveFocus: true,
      position: 'relative',
      secondIsEmpty: true,
    });
  });
}

test('reordering leaves a sibling destroyed by a focus callback detached', async ({ page }) => {
  const labels = await page.evaluate(() => {
    const { createScreenGui, createFrame, createTextInput } = window.framekit;
    const gui = createScreenGui();
    const parent = createFrame();
    parent.Parent = gui;
    Object.defineProperty(parent.unsafeElement, 'moveBefore', { value: undefined });
    const [first, removed, last] = ['First', 'Removed', 'Last'].map((AccessibleLabel) => {
      const child = createTextInput({ AccessibleLabel });
      child.Parent = parent;

      return child;
    });
    gui.mount('#root');
    first!.focus();
    first!.on('focus', () => removed!.destroy(), { once: true });

    parent.reorderChildren([last!, removed!, first!]);

    return {
      logical: parent.getChildren().map((child) => (child === last ? 'Last' : 'First')),
      dom: Array.from(parent.unsafeElement.children, (child) => child.getAttribute('aria-label')),
    };
  });

  expect(labels).toEqual({ logical: ['Last', 'First'], dom: ['Last', 'First'] });
});

test('disposing keyed children from a reorder blur releases the staged and retained views', async ({
  page,
}) => {
  const result = await page.evaluate(() => {
    const {
      bindKeyedChildren,
      createFrame,
      createObservableValue,
      createScreenGui,
      createTextInput,
    } = window.framekit;
    const gui = createScreenGui();
    const parent = createFrame();
    const unrelated = createFrame();
    parent.Parent = gui;
    unrelated.Parent = parent;
    gui.mount('#root');
    Object.defineProperty(parent.unsafeElement, 'moveBefore', { value: undefined });

    const items = createObservableValue([1, 2]);
    const created = new Map<number, ReturnType<typeof createTextInput>>();
    const dispose = bindKeyedChildren(parent, items, {
      key: (item) => item,
      create: (item) => {
        const view = createTextInput({ Text: String(item) });
        created.set(item, view);

        return view;
      },
    });

    const focused = created.get(1)!;
    focused.focus();
    focused.on('blur', dispose, { once: true });
    items.set([2, 3, 1]);
    items.set([4]);

    const result = {
      destroyed: [...created].map(([item, view]) => [item, view.isDestroyed()]),
      keptUnrelated: parent.getChildren().length === 1 && unrelated.Parent === parent,
      domMatches: parent.unsafeElement.children.length === 1 && unrelated.unsafeElement.isConnected,
    };

    gui.destroy();

    return result;
  });

  expect(result).toEqual({
    destroyed: [
      [1, true],
      [2, true],
      [3, true],
    ],
    keptUnrelated: true,
    domMatches: true,
  });
});

test('preserves focus and selection updates made by callbacks during fallback moves', async ({
  page,
}) => {
  const result = await page.evaluate(() => {
    const { createScreenGui, createFrame, createTextInput } = window.framekit;
    const gui = createScreenGui();
    const before = createFrame();
    const after = createFrame();
    before.Parent = gui;
    after.Parent = gui;
    Object.defineProperty(after.unsafeElement, 'moveBefore', { value: undefined });
    Object.defineProperty(before.unsafeElement, 'moveBefore', { value: undefined });
    const field = createTextInput({ Text: 'Persistent selection' });
    field.Parent = before;
    const outside = createTextInput();
    outside.Parent = gui;
    gui.mount('#root');

    field.focus();
    field.unsafeElement.setSelectionRange(1, 2);
    field.on('focus', () => field.unsafeElement.setSelectionRange(5, 8), { once: true });
    field.Parent = after;
    const selection = [field.unsafeElement.selectionStart, field.unsafeElement.selectionEnd];

    field.on('blur', () => outside.focus(), { once: true });
    field.Parent = before;

    return { selection, outsideFocused: document.activeElement === outside.unsafeElement };
  });

  expect(result).toEqual({ selection: [5, 8], outsideFocused: true });
});

test('layout sorting aligns visual order with native tab order', async ({ page }) => {
  await page.evaluate(() => {
    const { createScreenGui, createFrame, createTextButton, createUIListLayout } = window.framekit;
    const gui = createScreenGui();
    const parent = createFrame();
    parent.Parent = gui;

    const first = createTextButton({ Text: 'First', LayoutOrder: 2 });
    const second = createTextButton({ Text: 'Second', LayoutOrder: 1 });
    // Explicit tab stops also exercise WebKit with macOS keyboard navigation defaults.
    first.unsafeElement.tabIndex = 0;
    second.unsafeElement.tabIndex = 0;
    first.Parent = parent;
    second.Parent = parent;
    createUIListLayout().Parent = parent;
    gui.mount('#root');
    second.focus();
  });
  await expect(page.getByRole('button', { name: 'Second' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'First' })).toBeFocused();
});

test('keyed collection updates retain focused controls and release removed views', async ({
  page,
}) => {
  const result = await page.evaluate(() => {
    const {
      createScreenGui,
      createFrame,
      createTextInput,
      createObservableValue,
      bindKeyedChildren,
    } = window.framekit;

    const gui = createScreenGui();
    const parent = createFrame();
    parent.Parent = gui;
    gui.mount('#root');

    const items = createObservableValue<readonly number[]>([1, 2]);
    let destroyed = 0;
    bindKeyedChildren(parent, items, {
      key: (id) => id,

      create: (id) => {
        const input = createTextInput({ Text: `item ${id}` });
        input.onDestroy(() => {
          destroyed += 1;
        });

        return input;
      },
    });

    const focused = parent.getChildren()[1]!;

    if (!focused.isA('TextInput')) {
      throw new Error('Expected an input');
    }

    focused.focus();
    focused.unsafeElement.setSelectionRange(1, 4);
    items.set([2, 3, 1]);

    const retained = parent.getChildren()[0] === focused;
    const selection = focused.unsafeElement.selectionStart;
    const active = document.activeElement === focused.unsafeElement;
    items.set([2]);

    const removed = destroyed;
    gui.destroy();

    return { retained, selection, active, removed, destroyed };
  });

  expect(result).toEqual({ retained: true, selection: 1, active: true, removed: 2, destroyed: 3 });
});
