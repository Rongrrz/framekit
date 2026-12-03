import { bindMenu, createFrame, createTextButton } from 'framekit';
import { expect, it } from 'vitest';

it('rejects a menu ID owned by a different element before applying menu semantics', () => {
  const trigger = createTextButton();
  const menu = createFrame();
  const item = createTextButton();
  item.Parent = menu;
  const unrelated = document.createElement('div');
  unrelated.id = menu.unsafeElement.id = 'actions';
  document.body.append(unrelated, trigger.unsafeElement, menu.unsafeElement);

  expect(() => bindMenu(trigger, menu, [item])).toThrow(/unique.*id/i);
  expect(trigger.unsafeElement.hasAttribute('aria-controls')).toBe(false);
  expect(menu.unsafeElement.hasAttribute('role')).toBe(false);
  expect(item.unsafeElement.hasAttribute('role')).toBe(false);
  trigger.destroy();
  menu.destroy();
});
