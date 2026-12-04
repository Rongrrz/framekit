import { expect, openFrameKit, test } from './fixtures.js';

test.beforeEach(async ({ page }) => {
  await openFrameKit(page);
  await page.evaluate(() => {
    const {
      createScreenGui,
      createFrame,
      createTextButton,
      createTextInput,
      createUIListLayout,
      createObservableValue,
      bindTreeView,
      bindMenu,
      bindDialog,
      udim2FromOffset,
    } = window.framekit;

    const gui = createScreenGui();
    const tree = createFrame({ Size: udim2FromOffset(200, 200) });
    tree.unsafeElement.setAttribute('aria-label', 'Objects');
    tree.Parent = gui;
    createUIListLayout().Parent = tree;

    const rows = ['Folder', 'Alpha', 'Beta'].map((Text) => {
      const row = createTextButton({ Text, Size: udim2FromOffset(200, 32) });
      row.Parent = tree;

      return row;
    });

    const source = createObservableValue(
      rows.map((node, index) => ({
        node,
        label: node.Text,
        level: index === 0 ? 1 : 2,
        ...(index === 0 ? { expanded: true } : {}),
      })),
    );

    bindTreeView(tree, source, {
      onSelect: (node) =>
        (tree.unsafeElement.dataset.selected = node.unsafeElement.textContent ?? ''),

      onToggle: () => {
        source.set(
          source
            .get()
            .slice(0, 1)
            .map((item) => ({ ...item, expanded: false })),
        );
        rows.slice(1).forEach((row) => row.destroy());
      },
    });

    const trigger = createTextButton({ Text: 'Actions', Position: udim2FromOffset(250, 0) });
    trigger.Parent = gui;

    const menu = createFrame({ Size: udim2FromOffset(160, 96) });
    menu.Parent = gui;
    createUIListLayout().Parent = menu;

    const commands = ['Copy', 'Disabled', 'Delete'].map((Text) => {
      const item = createTextButton({
        Text,
        Disabled: Text === 'Disabled',
        Size: udim2FromOffset(160, 32),
      });

      item.Parent = menu;

      return item;
    });

    bindMenu(trigger, menu, commands);

    const openDialog = createTextButton({ Text: 'Open dialog', Position: udim2FromOffset(400, 0) });
    openDialog.Parent = gui;

    const dialog = createFrame({
      Size: udim2FromOffset(300, 200),
      Position: udim2FromOffset(300, 180),
      TagName: 'dialog',
    });

    dialog.unsafeElement.setAttribute('aria-label', 'Outer dialog');
    dialog.Parent = gui;

    const input = createTextInput({ Text: 'edit me', Size: udim2FromOffset(200, 40) });
    input.unsafeElement.setAttribute('aria-label', 'Dialog input');
    input.Parent = dialog;

    const outer = bindDialog(dialog, { initialFocus: input });
    openDialog.onClick(() => outer.open(openDialog));

    const inner = createFrame({
      Size: udim2FromOffset(220, 120),
      Position: udim2FromOffset(350, 240),
      TagName: 'dialog',
    });

    inner.unsafeElement.setAttribute('aria-label', 'Inner dialog');
    inner.Parent = dialog;

    const innerInput = createTextInput();
    innerInput.unsafeElement.setAttribute('aria-label', 'Inner input');
    innerInput.Parent = inner;

    const nested = bindDialog(inner, { initialFocus: innerInput });

    const nestedTrigger = createTextButton({
      Text: 'Open nested',
      Position: udim2FromOffset(0, 60),
    });

    nestedTrigger.Parent = dialog;
    nestedTrigger.onClick(() => nested.open(nestedTrigger));
    gui.mount('#root');
  });
});

test('tree navigation separates focus from selection and collapses focused descendants predictably', async ({
  page,
}) => {
  const tree = page.getByRole('tree', { name: 'Objects' });
  await tree.getByRole('treeitem', { name: 'Folder' }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(tree.getByRole('treeitem', { name: 'Alpha' })).toBeFocused();
  await page.keyboard.press('b');
  await expect(tree.getByRole('treeitem', { name: 'Beta' })).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(tree).toHaveAttribute('data-selected', 'Beta');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(tree.getByRole('treeitem', { name: 'Folder' })).toHaveAttribute(
    'aria-expanded',
    'false',
  );
  await expect(tree.getByRole('treeitem')).toHaveCount(1);
  await expect(tree.getByRole('treeitem')).toBeFocused();
});

test('tree refresh recovers from row removal and respects an intentional blur', async ({
  page,
}) => {
  const result = await page.evaluate(() => {
    const { bindTreeView, createFrame, createObservableValue, createTextButton } = window.framekit;
    const root = createFrame();
    document.body.append(root.unsafeElement);
    const rows = ['First', 'Second', 'Third'].map((label) => {
      const node = createTextButton({ Text: label });
      node.Parent = root;

      return { node, label, level: 1 };
    });
    const source = createObservableValue(rows);
    bindTreeView(root, source, { onSelect: () => {}, onToggle: () => {} });
    const [first, second, third] = rows;
    first!.node.focus();
    first!.node.destroy();
    source.set([second!, third!]);
    const recovered = document.activeElement === second!.node.unsafeElement;

    second!.node.unsafeElement.blur();
    source.set([third!]);
    const stayedOutside = document.activeElement === document.body;
    const nextTabStop = third!.node.unsafeElement.tabIndex;
    root.destroy();

    return { recovered, stayedOutside, nextTabStop };
  });

  expect(result).toEqual({ recovered: true, stayedOutside: true, nextTabStop: 0 });
});

for (const scope of ['document', 'shadow root']) {
  test(`menu navigation and keyboard activation work in the ${scope}`, async ({ page }) => {
    if (scope === 'shadow root') {
      await page.locator('#root > [data-framekit="ScreenGui"]').evaluate((gui) => {
        const host = document.createElement('div');
        gui.before(host);
        host.attachShadow({ mode: 'open' }).append(gui);
      });
    }

    const trigger = page.getByRole('button', { name: 'Actions' });
    const menu = page.getByRole('menu');
    const copy = menu.getByRole('menuitem', { name: 'Copy' });
    await trigger.focus();
    await page.keyboard.press('ArrowDown');
    await expect(copy).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(menu.getByRole('menuitem', { name: 'Delete' })).toBeFocused();
    await page.keyboard.press('c');
    await expect(copy).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
    await expect(menu).toBeHidden();

    await page.keyboard.press('ArrowDown');
    await expect(copy).toBeFocused();
    await copy.evaluate((command) => {
      command.addEventListener('click', () => {
        document.body.dataset.command = 'Copy';
      });
    });
    await page.keyboard.press('Enter');
    await expect(page.locator('body')).toHaveAttribute('data-command', 'Copy');
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
  });
}

for (const kind of ['tree', 'menu'] as const) {
  test(`${kind} typeahead refines matching prefixes and cycles repeated letters`, async ({
    page,
  }) => {
    await page.clock.install();
    await page.evaluate((kind) => {
      const {
        createScreenGui,
        createFrame,
        createTextButton,
        createUIListLayout,
        createObservableValue,
        bindTreeView,
        bindMenu,
        udim2FromOffset,
      } = window.framekit;

      const gui = createScreenGui();
      const labels = ['Apple', 'Apricot', 'Banana', '🌿 Almond', '🌿 Anise', 'Éclair'];
      const control = createFrame({ Size: udim2FromOffset(200, labels.length * 32) });
      control.unsafeElement.dataset.testid = 'typeahead-control';
      control.Parent = gui;
      createUIListLayout().Parent = control;

      const rows = labels.map((Text) => {
        const row = createTextButton({ Text, Size: udim2FromOffset(200, 32) });
        row.Parent = control;

        return row;
      });

      gui.mount('#root');

      if (kind === 'tree') {
        bindTreeView(
          control,
          createObservableValue(rows.map((node) => ({ node, label: node.Text, level: 1 }))),
          { onSelect: () => undefined, onToggle: () => undefined },
        );
      } else {
        const trigger = createTextButton({ Text: 'Fruit actions' });
        trigger.Parent = gui;
        bindMenu(trigger, control, rows).open();
      }

      rows[2]!.focus();
    }, kind);

    const control = page.getByTestId('typeahead-control');
    const role = kind === 'tree' ? 'treeitem' : 'menuitem';
    const apple = control.getByRole(role, { name: 'Apple', exact: true });
    const apricot = control.getByRole(role, { name: 'Apricot', exact: true });

    for (const key of ['a', 'p', 'p']) {
      await page.keyboard.press(key);
      await expect(apple).toBeFocused();
    }

    await page.clock.fastForward(701);
    await page.keyboard.press('a');
    await expect(apricot).toBeFocused();
    await page.keyboard.press('p');
    await expect(apricot).toBeFocused();
    await page.keyboard.press('p');
    await expect(apple).toBeFocused();

    await page.clock.fastForward(701);
    await page.keyboard.press('a');
    await expect(apricot).toBeFocused();
    await page.keyboard.press('a');
    await expect(apple).toBeFocused();
    await page.keyboard.press('a');
    await expect(apricot).toBeFocused();

    const typeCharacter = (key: string) =>
      control.locator(':focus').dispatchEvent('keydown', { key, bubbles: true, cancelable: true });

    await page.clock.fastForward(701);
    await typeCharacter('🌿');
    await expect(control.getByRole(role, { name: '🌿 Almond', exact: true })).toBeFocused();
    await typeCharacter('🌿');
    await expect(control.getByRole(role, { name: '🌿 Anise', exact: true })).toBeFocused();

    await page.clock.fastForward(701);
    await typeCharacter('e\u0301');
    await expect(control.getByRole(role, { name: 'Éclair', exact: true })).toBeFocused();
  });
}

test('nested native dialogs contain focus and restore the opener one Escape at a time', async ({
  page,
}) => {
  await page.getByRole('button', { name: 'Open dialog', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Dialog input', exact: true })).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(page.getByRole('textbox', { name: 'Dialog input', exact: true })).toBeFocused();
  await page.getByRole('button', { name: 'Open nested' }).click();
  await expect(page.getByRole('textbox', { name: 'Inner input' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('dialog', { name: 'Inner dialog' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Inner dialog' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Open nested' })).toBeFocused();
  await expect(page.getByRole('dialog', { name: 'Outer dialog' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Outer dialog' })).toBeHidden();
  await expect(page.getByRole('button', { name: 'Open dialog', exact: true })).toBeFocused();
});

test('menu activation works once for custom commands and stays inside a scrolled viewport', async ({
  page,
}) => {
  await page.evaluate(() => {
    const {
      createScreenGui,
      createFrame,
      createTextButton,
      createTextLabel,
      bindMenu,
      udim2FromOffset,
      vector2,
    } = window.framekit;

    const gui = createScreenGui();
    const trigger = createTextButton({ Text: 'Custom actions' });
    trigger.Parent = gui;

    const menu = createFrame({ Size: udim2FromOffset(160, 96) });
    menu.Parent = gui;
    menu.unsafeElement.dataset.testid = 'custom-menu';

    const command = createTextLabel({ Text: 'Run command', Size: udim2FromOffset(160, 32) });
    command.Parent = menu;

    const disabled = createTextLabel({
      Text: 'Blocked command',
      Position: udim2FromOffset(0, 32),
      Size: udim2FromOffset(160, 32),
    });

    disabled.unsafeElement.setAttribute('aria-disabled', 'true');
    disabled.Parent = menu;

    let count = 0;
    command.on('click', () => {
      menu.unsafeElement.dataset.count = String(++count);
    });

    disabled.on('click', () => {
      menu.unsafeElement.dataset.blocked = 'activated';
    });

    const controller = bindMenu(trigger, menu, [command, disabled]);
    gui.mount('#root');
    document.body.style.height = '2000px';
    window.scrollTo(0, 200);
    controller.open(vector2(innerWidth - 2, innerHeight - 2));
  });

  const menu = page.getByTestId('custom-menu');
  const bounds = await menu.boundingBox();
  const viewport = page.viewportSize()!;
  expect(bounds!.x).toBeGreaterThanOrEqual(0);
  expect(bounds!.y).toBeGreaterThanOrEqual(0);
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(bounds!.y + bounds!.height).toBeLessThanOrEqual(viewport.height + 1);
  await menu
    .getByRole('menuitem', { name: 'Blocked command' })
    .evaluate((node: HTMLElement) => node.click());
  await expect(menu).not.toHaveAttribute('data-blocked');
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Run command' })).toBeFocused();
  await page.keyboard.press('Space');
  await expect(menu).toHaveAttribute('data-count', '1');
  await expect(menu).toBeHidden();
  await expect(page.getByRole('button', { name: 'Custom actions' })).toBeFocused();
});

test('a cancelled native menu opening preserves its position, semantics, and outside focus', async ({
  page,
}) => {
  const state = await page.evaluate(() => {
    const { bindMenu, createFrame, createTextButton, udim2FromOffset, vector2 } = window.framekit;
    const trigger = createTextButton();
    const outside = createTextButton();
    const menu = createFrame({ Position: udim2FromOffset(15, 25) });
    const command = createTextButton();
    command.Parent = menu;
    document.body.append(trigger.unsafeElement, outside.unsafeElement);
    const controller = bindMenu(trigger, menu, [command]);

    outside.focus();
    let rejectedDetachedMenu = false;

    try {
      controller.open(vector2(200, 150));
    } catch (error) {
      rejectedDetachedMenu = error instanceof DOMException && error.name === 'InvalidStateError';
    }

    const detached = {
      rejected: rejectedDetachedMenu,
      position: [menu.Position.X.Offset, menu.Position.Y.Offset],
    };

    document.body.append(menu.unsafeElement);
    menu.unsafeElement.addEventListener('beforetoggle', (event) => event.preventDefault(), {
      once: true,
    });
    controller.open(vector2(200, 150));
    const cancelled = {
      open: menu.unsafeElement.matches(':popover-open'),
      expanded: trigger.unsafeElement.getAttribute('aria-expanded'),
      position: [menu.Position.X.Offset, menu.Position.Y.Offset],
      outsideFocused: document.activeElement === outside.unsafeElement,
    };

    controller.close();
    const closedKeepsFocus = document.activeElement === outside.unsafeElement;
    controller.open(vector2(200, 150));

    return {
      detached,
      cancelled,
      closedKeepsFocus,
      retry: {
        open: menu.unsafeElement.matches(':popover-open'),
        expanded: trigger.unsafeElement.getAttribute('aria-expanded'),
        commandFocused: document.activeElement === command.unsafeElement,
      },
    };
  });

  expect(state.detached).toEqual({ rejected: true, position: [15, 25] });
  expect(state.cancelled).toEqual({
    open: false,
    expanded: 'false',
    position: [15, 25],
    outsideFocused: true,
  });
  expect(state.closedKeepsFocus).toBe(true);
  expect(state.retry).toEqual({ open: true, expanded: 'true', commandFocused: true });
});

test('menu navigation respects shadow-root text editing and focus moved by a command', async ({
  page,
}) => {
  const state = await page.evaluate(() => {
    const { bindMenu, createFrame, createTextButton, createTextInput } = window.framekit;
    const trigger = createFrame();
    trigger.unsafeElement.tabIndex = 0;
    const editor = createTextInput();
    editor.Parent = trigger;
    const outside = createTextInput();
    const menu = createFrame();
    menu.Parent = trigger;
    const shadow = trigger.unsafeElement.attachShadow({ mode: 'open' });
    shadow.append(editor.unsafeElement, document.createElement('slot'));
    const command = createTextButton();
    command.Parent = menu;
    document.body.append(trigger.unsafeElement, outside.unsafeElement);
    command.onClick(() => outside.focus());
    const controller = bindMenu(trigger, menu, [command]);

    editor.focus();
    const keydown = new KeyboardEvent('keydown', {
      key: 'ArrowDown',
      bubbles: true,
      cancelable: true,
      composed: true,
    });
    editor.unsafeElement.dispatchEvent(keydown);
    const edit = {
      keyHandled: keydown.defaultPrevented,
      menuOpened: menu.unsafeElement.matches(':popover-open'),
      editorFocused: shadow.activeElement === editor.unsafeElement,
    };

    editor.unsafeElement.click();
    const editorClickOpened = menu.unsafeElement.matches(':popover-open');
    controller.open();
    command.unsafeElement.click();

    return {
      edit,
      editorClickOpened,
      menuClosed: !menu.unsafeElement.matches(':popover-open'),
      outsideFocused: document.activeElement === outside.unsafeElement,
    };
  });

  expect(state).toEqual({
    edit: { keyHandled: false, menuOpened: false, editorFocused: true },
    editorClickOpened: false,
    menuClosed: true,
    outsideFocused: true,
  });
});

test('invalid initial dialog focus fails before opening a modal or moving focus', async ({
  page,
}) => {
  const result = await page.evaluate(() => {
    const { createFrame, createTextButton, createTextInput, bindDialog } = window.framekit;
    const dialog = createFrame({ TagName: 'dialog' });
    document.body.append(dialog.unsafeElement);

    const input = createTextInput();
    input.Parent = dialog;

    const controller = bindDialog(dialog, { initialFocus: input });
    const opener = createTextButton();
    document.body.append(opener.unsafeElement);
    opener.focus();
    input.destroy();

    let rejected = false;

    try {
      controller.open(opener);
    } catch {
      rejected = true;
    }

    const result = {
      rejected,
      open: dialog.unsafeElement.hasAttribute('open'),
      focusKept: document.activeElement === opener.unsafeElement,
    };

    dialog.destroy();
    opener.destroy();

    return result;
  });

  expect(result).toEqual({ rejected: true, open: false, focusKept: true });
});

test('a failed dialog opening leaves later focus alone and can be retried', async ({ page }) => {
  const state = await page.evaluate(() => {
    const { bindDialog, createFrame, createTextButton } = window.framekit;
    const dialog = createFrame({ TagName: 'dialog' });
    const input = createTextButton();
    input.Parent = dialog;
    const opener = createTextButton();
    const outside = createTextButton();
    document.body.append(opener.unsafeElement, outside.unsafeElement);
    opener.focus();
    const controller = bindDialog(dialog, { initialFocus: input });
    let failed = false;

    try {
      controller.open(opener);
    } catch (error) {
      failed = error instanceof DOMException && error.name === 'InvalidStateError';
    }

    outside.focus();
    controller.close();
    const outsideStillFocused = document.activeElement === outside.unsafeElement;

    document.body.append(dialog.unsafeElement);
    controller.open(opener);
    const openedAndFocusedInput = document.activeElement === input.unsafeElement;
    controller.close();

    return {
      failed,
      outsideStillFocused,
      openedAndFocusedInput,
      restoredOpener: document.activeElement === opener.unsafeElement,
    };
  });

  expect(state).toEqual({
    failed: true,
    outsideStillFocused: true,
    openedAndFocusedInput: true,
    restoredOpener: true,
  });
});

test('a focus callback can reopen a closing dialog with a different opener', async ({ page }) => {
  const state = await page.evaluate(() => {
    const { bindDialog, createFrame, createTextButton } = window.framekit;
    const dialog = createFrame({ TagName: 'dialog' });
    const command = createTextButton();
    command.Parent = dialog;
    const priorFocus = createTextButton();
    const firstOpener = createTextButton();
    const secondOpener = createTextButton();
    document.body.append(
      priorFocus.unsafeElement,
      firstOpener.unsafeElement,
      secondOpener.unsafeElement,
      dialog.unsafeElement,
    );

    priorFocus.focus();
    const controller = bindDialog(dialog, { initialFocus: command });
    controller.open(firstOpener);
    priorFocus.on('focus', () => controller.open(secondOpener), { once: true });
    controller.close();

    const reopened = (dialog.unsafeElement as HTMLDialogElement).open;
    const focusedCommand = document.activeElement === command.unsafeElement;
    controller.close();

    return {
      reopened,
      focusedCommand,
      restoredSecondOpener: document.activeElement === secondOpener.unsafeElement,
    };
  });

  expect(state).toEqual({ reopened: true, focusedCommand: true, restoredSecondOpener: true });
});
