import { expect, openFrameKit, test } from './fixtures.js';

for (const bindBeforeMount of [false, true]) {
  test(`keeps a popover in its trigger's shadow root (bound before mount: ${bindBeforeMount})`, async ({
    page,
  }) => {
    await openFrameKit(page);
    const linked = await page.evaluate((bindBeforeMount) => {
      const { bindPopover, createFrame, createScreenGui, createTextButton, udim2FromOffset } =
        window.framekit;
      const host = document.createElement('div');
      const shadow = host.attachShadow({ mode: 'open' });
      const mount = document.createElement('div');
      const unrelated = document.createElement('div');
      unrelated.id = 'shadow-actions';
      document.querySelector('#root')!.append(host, unrelated);
      shadow.append(mount);

      const gui = createScreenGui();
      const trigger = createTextButton({ Text: 'Shadow actions' });
      trigger.Parent = gui;
      const panel = createFrame({ Size: udim2FromOffset(120, 50) });
      const command = createTextButton({ Text: 'Shadow command' });
      command.Parent = panel;

      if (!bindBeforeMount) {
        gui.mount(mount);
        panel.unsafeElement.id = unrelated.id;
      }

      bindPopover(trigger, panel);

      if (bindBeforeMount) {
        gui.mount(mount);
      }

      const id = trigger.unsafeElement.getAttribute('aria-controls')!;

      return shadow.getElementById(id) === panel.unsafeElement;
    }, bindBeforeMount);

    expect(linked).toBe(true);
    const trigger = page.getByRole('button', { name: 'Shadow actions' });
    await trigger.focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('button', { name: 'Shadow command' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
    await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });
}

test('popover Tab skips unavailable controls and resumes the page tab order after the trigger', async ({
  page,
}) => {
  await openFrameKit(page);
  await page.evaluate(() => {
    const { bindPopover, createFrame, createScreenGui, createTextButton, udim2FromOffset } =
      window.framekit;
    const gui = createScreenGui();
    const next = createTextButton({ Text: 'Next in tab order' });
    next.unsafeElement.tabIndex = 3;
    next.Parent = gui;
    const trigger = createTextButton({ Text: 'Actions', Position: udim2FromOffset(0, 110) });
    trigger.unsafeElement.tabIndex = 2;
    trigger.Parent = gui;
    const later = createTextButton({
      Text: 'Later in tab order',
      Position: udim2FromOffset(0, 220),
    });
    later.unsafeElement.tabIndex = 0;
    later.Parent = gui;

    const panel = createFrame({ Size: udim2FromOffset(180, 150) });
    const choices = ['Hidden first', 'Copy', 'Export', 'Hidden last'];

    for (const [index, Text] of choices.entries()) {
      const command = createTextButton({
        Text,
        Visible: index !== 0,
        Position: udim2FromOffset(0, index * 35),
        Size: udim2FromOffset(160, 32),
      });
      command.unsafeElement.tabIndex = 0;

      if (index === choices.length - 1) {
        command.unsafeElement.style.visibility = 'hidden';
      }

      command.Parent = panel;
    }

    bindPopover(trigger, panel);
    gui.mount('#root');
  });

  const trigger = page.getByRole('button', { name: 'Actions' });
  const copy = page.getByRole('button', { name: 'Copy' });
  await trigger.focus();
  await page.keyboard.press('ArrowDown');
  await expect(copy).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(trigger).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(copy).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Export' })).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Next in tab order' })).toBeFocused();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
});

test('Escape dismisses the most recently opened popover first', async ({ page }) => {
  await openFrameKit(page);
  await page.evaluate(() => {
    const { bindPopover, createFrame, createScreenGui, createTextButton, udim2FromOffset } =
      window.framekit;
    const gui = createScreenGui();
    const triggers = ['Open last', 'Open first'].map((Text, index) => {
      const trigger = createTextButton({ Text, Position: udim2FromOffset(index * 160, 0) });
      trigger.Parent = gui;
      const panel = createFrame();
      const command = createTextButton({ Text: `${Text} command` });
      command.Parent = panel;
      bindPopover(trigger, panel);

      return trigger;
    });
    gui.mount('#root');
    triggers[1]!.unsafeElement.click();
    triggers[0]!.unsafeElement.click();
  });

  const latest = page.getByRole('button', { name: 'Open last', exact: true });
  const earlier = page.getByRole('button', { name: 'Open first', exact: true });
  await expect(latest).toHaveAttribute('aria-expanded', 'true');
  await expect(earlier).toHaveAttribute('aria-expanded', 'true');
  await page.getByRole('button', { name: 'Open last command' }).focus();

  await page.keyboard.press('Escape');
  await expect(latest).toHaveAttribute('aria-expanded', 'false');
  await expect(earlier).toHaveAttribute('aria-expanded', 'true');
  await expect(latest).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(earlier).toHaveAttribute('aria-expanded', 'false');
});

test('a cancelled native popover opening leaves the trigger collapsed and can be retried', async ({
  page,
}) => {
  await openFrameKit(page);
  await page.evaluate(() => {
    const { bindPopover, createFrame, createScreenGui, createTextButton } = window.framekit;
    const gui = createScreenGui();
    const trigger = createTextButton({ Text: 'Open actions' });
    trigger.Parent = gui;
    const panel = createFrame();
    const command = createTextButton({ Text: 'Run command' });
    command.Parent = panel;

    bindPopover(trigger, panel, {
      onShow: () => {
        trigger.unsafeElement.dataset.shown = 'true';
      },
    });
    gui.mount('#root');
    const layer = panel.unsafeElement.closest('[popover]')!;
    layer.addEventListener('beforetoggle', (event) => event.preventDefault(), { once: true });
  });

  const trigger = page.getByRole('button', { name: 'Open actions' });
  const command = page.getByRole('button', { name: 'Run command' });
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(trigger).not.toHaveAttribute('data-shown');
  await expect(command).toBeHidden();

  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(trigger).toHaveAttribute('data-shown', 'true');
  await expect(command).toBeVisible();
});
