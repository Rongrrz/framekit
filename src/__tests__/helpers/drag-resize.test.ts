import { bindDraggable, bindResizable, createFrame, udim2FromOffset } from 'framekit';
import { inspectInstance } from 'framekit/devtools';
import { expect, it, vi } from 'vitest';

it('releases an active capture and restores caller handle state when its target is destroyed', () => {
  const target = createFrame({ Position: udim2FromOffset(10, 10) });
  const handle = createFrame();
  const element = handle.unsafeElement;
  element.tabIndex = -1;
  element.style.setProperty('cursor', 'crosshair', 'important');
  vi.spyOn(target.unsafeElement, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(10, 10, 100, 100),
  );
  let captured: number | undefined;
  Object.assign(element, {
    setPointerCapture: (id: number) => {
      captured = id;
    },
    hasPointerCapture: (id: number) => captured === id,
    releasePointerCapture: () => {
      captured = undefined;
    },
  });
  const dispose = bindDraggable(target, { handle });
  element.dispatchEvent(
    new PointerEvent('pointerdown', {
      pointerId: 7,
      button: 0,
      clientX: 20,
      clientY: 20,
      cancelable: true,
    }),
  );
  expect(captured).toBe(7);
  element.dispatchEvent(
    new PointerEvent('pointermove', { pointerId: 7, clientX: 40, clientY: 30 }),
  );
  expect(target.Position).toEqual(udim2FromOffset(30, 20));
  target.destroy();
  expect(captured).toBeUndefined();
  expect(element.tabIndex).toBe(-1);
  expect(element.style.cursor).toBe('crosshair');
  expect(element.style.getPropertyPriority('cursor')).toBe('important');
  expect(() =>
    element.dispatchEvent(
      new PointerEvent('pointermove', { pointerId: 7, clientX: 100, clientY: 100 }),
    ),
  ).not.toThrow();
  dispose();
  handle.destroy();
});

it('rejects automatic resize targets before modifying their handles', () => {
  const target = createFrame({ AutomaticSize: 'XY' });
  const handle = createFrame();
  expect(() => bindResizable(target, { handle, edge: 'Right' })).toThrow(/AutomaticSize/);
  expect(handle.unsafeElement.hasAttribute('tabindex')).toBe(false);
  expect(handle.unsafeElement.style.touchAction).not.toBe('none');
  target.destroy();
  handle.destroy();
});

it('does not capture the pointer if focusing the handle destroys its drag target', () => {
  const target = createFrame();
  const handle = createFrame();
  const capture = vi.fn();
  Object.assign(handle.unsafeElement, { setPointerCapture: capture });
  vi.spyOn(target.unsafeElement, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(10, 10, 100, 100),
  );
  document.body.append(handle.unsafeElement);
  bindDraggable(target, { handle });
  handle.on('focus', () => target.destroy());

  handle.unsafeElement.dispatchEvent(
    new PointerEvent('pointerdown', { pointerId: 7, button: 0, clientX: 20, cancelable: true }),
  );

  expect(target.isDestroyed()).toBe(true);
  expect(capture).not.toHaveBeenCalled();
  expect(handle.unsafeElement.style.cursor).toBe('');
  handle.destroy();
});

it('starts dragging from the geometry set by a focus callback', () => {
  const target = createFrame({ Position: udim2FromOffset(10, 10) });
  const handle = createFrame();
  document.body.append(handle.unsafeElement);
  vi.spyOn(target.unsafeElement, 'getBoundingClientRect').mockImplementation(() => {
    const { X, Y } = target.Position;

    return new DOMRect(X.Offset, Y.Offset, 100, 100);
  });
  bindDraggable(target, { handle });
  handle.on('focus', () => {
    target.Position = udim2FromOffset(100, 50);
  });

  handle.unsafeElement.dispatchEvent(
    new PointerEvent('pointerdown', { pointerId: 7, button: 0, clientX: 20, clientY: 20 }),
  );
  handle.unsafeElement.dispatchEvent(
    new PointerEvent('pointermove', { pointerId: 7, clientX: 40, clientY: 30 }),
  );

  expect(target.Position).toEqual(udim2FromOffset(120, 60));
  target.destroy();
  handle.destroy();
});

it('restores the handle and releases registrations when drag setup fails', () => {
  const target = createFrame();
  const handle = createFrame();
  handle.unsafeElement.tabIndex = 3;
  handle.unsafeElement.style.cursor = 'crosshair';
  const originalCleanups = [target, handle].map(
    (node) => inspectInstance(node).cleanupRegistrations,
  );
  const failure = new Error('Window listener setup failed.');
  vi.spyOn(window, 'addEventListener').mockImplementationOnce(() => {
    throw failure;
  });

  expect(() => bindDraggable(target, { handle })).toThrow(failure);
  expect(handle.unsafeElement.tabIndex).toBe(3);
  expect(handle.unsafeElement.style.cursor).toBe('crosshair');
  expect([target, handle].map((node) => inspectInstance(node).cleanupRegistrations)).toEqual(
    originalCleanups,
  );
  target.destroy();
  handle.destroy();
});
