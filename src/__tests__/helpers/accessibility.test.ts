import { createFrame, createTextButton, setAccessibility } from 'framekit';
import { expect, it } from 'vitest';

it('patches semantics, preserves omitted fields, and explicitly removes optional fields', () => {
  const frame = createFrame();
  setAccessibility(frame, { role: 'heading', level: 2, label: 'Inventory', focusable: false });
  setAccessibility(frame, { level: 3 });
  expect(frame.unsafeElement.outerHTML).toContain('role="heading"');
  expect(frame.unsafeElement.getAttribute('aria-level')).toBe('3');
  expect(frame.unsafeElement.getAttribute('aria-label')).toBe('Inventory');
  expect(frame.unsafeElement.tabIndex).toBe(-1);
  setAccessibility(frame, { label: null, focusable: null });
  expect(frame.unsafeElement.hasAttribute('aria-label')).toBe(false);
  expect(frame.unsafeElement.hasAttribute('tabindex')).toBe(false);
  frame.destroy();
});

it('owns stable relationships and uses the existing AccessibleLabel property for controls', () => {
  const button = createTextButton();
  const panel = createFrame();
  setAccessibility(button, { label: 'Open inventory', controls: panel, expanded: false });
  const id = panel.unsafeElement.id;
  expect(id).not.toBe('');
  expect(button.AccessibleLabel).toBe('Open inventory');
  setAccessibility(button, { expanded: true, describedBy: panel });
  expect(button.unsafeElement.getAttribute('aria-controls')).toBe(id);
  expect(button.unsafeElement.getAttribute('aria-describedby')).toBe(id);
  expect(button.unsafeElement.getAttribute('aria-expanded')).toBe('true');
  button.AccessibleLabel = 'Close inventory';
  expect(button.unsafeElement.getAttribute('aria-label')).toBe('Close inventory');
  setAccessibility(button, { label: null, controls: null });
  expect(button.AccessibleLabel).toBe('');
  expect(button.unsafeElement.hasAttribute('aria-controls')).toBe(false);
  button.destroy();
  panel.destroy();
});

it('applies the patch before notifying control label observers', () => {
  const button = createTextButton();
  const panel = createFrame();
  let observedControls: string | null = null;

  button.onPropertyChanged('AccessibleLabel', () => {
    observedControls = button.unsafeElement.getAttribute('aria-controls');
    setAccessibility(button, { controls: null, expanded: false });
  });

  setAccessibility(button, { label: 'Show inventory', controls: panel, expanded: true });

  expect(observedControls).toBe(panel.unsafeElement.id);
  expect(button.unsafeElement.getAttribute('aria-controls')).toBeNull();
  expect(button.unsafeElement.getAttribute('aria-expanded')).toBe('false');
  button.destroy();
  panel.destroy();
});

it('rejects invalid patches and destroyed relationship targets before changing semantics', () => {
  const frame = createFrame();
  const related = createFrame();
  related.destroy();
  expect(() => setAccessibility(frame, { role: 'heading', level: 0 })).toThrow();
  expect(frame.unsafeElement.hasAttribute('role')).toBe(false);
  expect(() => setAccessibility(frame, { label: 'Invalid', controls: related })).toThrow(/live/);
  expect(frame.unsafeElement.hasAttribute('aria-label')).toBe(false);
  frame.destroy();
});

it('rejects a relationship ID that would resolve to a different element', () => {
  const button = createTextButton();
  const panel = createFrame();
  const unrelated = document.createElement('div');
  unrelated.id = panel.unsafeElement.id = 'inventory';
  document.body.append(unrelated, button.unsafeElement, panel.unsafeElement);

  expect(() => setAccessibility(button, { label: 'Open inventory', controls: panel })).toThrow(
    /unique.*id/i,
  );
  expect(button.AccessibleLabel).toBe('');
  expect(button.unsafeElement.hasAttribute('aria-controls')).toBe(false);
  button.destroy();
  panel.destroy();
});

it('rejects an ID relationship across connected DOM trees in the same document', () => {
  const button = createTextButton();
  const panel = createFrame();
  const shadow = document.createElement('div').attachShadow({ mode: 'open' });
  document.body.append(shadow.host, panel.unsafeElement);
  shadow.append(button.unsafeElement);

  expect(() => setAccessibility(button, { controls: panel })).toThrow(/same DOM tree/i);
  expect(button.unsafeElement.hasAttribute('aria-controls')).toBe(false);
  expect(panel.unsafeElement.id).toBe('');
  button.destroy();
  panel.destroy();
});

it('allows the same ID in separate shadow trees when the relationship stays local', () => {
  const button = createTextButton();
  const panel = createFrame();
  const first = document.createElement('div').attachShadow({ mode: 'open' });
  const second = document.createElement('div').attachShadow({ mode: 'open' });
  const other = document.createElement('div');
  other.id = panel.unsafeElement.id = 'inventory';
  document.body.append(second.host, first.host);
  second.append(other);
  first.append(button.unsafeElement, panel.unsafeElement);

  setAccessibility(button, { controls: panel });

  const id = button.unsafeElement.getAttribute('aria-controls')!;
  expect(first.getElementById(id)).toBe(panel.unsafeElement);
  expect(second.getElementById(id)).toBe(other);
  button.destroy();
  panel.destroy();
});
