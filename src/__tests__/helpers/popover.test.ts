import {
  createFrame,
  createScreenGui,
  createTextButton,
  type FloatingPanelContext,
  type PopoverOptions,
  type ScreenGui,
  udim2FromOffset,
  vector2,
  bindPopover,
  bindTooltip,
} from 'framekit';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { setupAnimationClock } from '../support/animation-clock.js';
import { destroyNodesAfterEach } from '../support/node-cleanup.js';

const clock = setupAnimationClock();

const trackNode = destroyNodesAfterEach();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('innerWidth', 800);
  vi.stubGlobal('innerHeight', 600);
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
});

const pointer = (element: HTMLElement, type: string, pointerType = 'mouse'): void => {
  element.dispatchEvent(
    new PointerEvent(type, { pointerType, clientX: 240, clientY: 220, bubbles: true }),
  );
};

const key = (element: HTMLElement, value: string, shiftKey = false): KeyboardEvent => {
  const event = new KeyboardEvent('keydown', {
    key: value,
    shiftKey,
    bubbles: true,
    cancelable: true,
  });

  element.dispatchEvent(event);

  return event;
};

const deferred = (): Readonly<{
  promise: Promise<void>;
  resolve: () => void;
  reject: (error: Error) => void;
}> => {
  let resolve!: () => void;
  let reject!: (error: Error) => void;

  const promise = new Promise<void>((done, fail) => {
    resolve = done;
    reject = fail;
  });

  return { promise, resolve, reject };
};

const fixture = () => {
  const root = createScreenGui();
  root.mount(document.body);
  trackNode(root);

  const target = createTextButton({ Text: 'Actions' });
  target.Parent = root;
  vi.spyOn(target.unsafeElement, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(200, 200, 100, 40),
  );

  const panel = createFrame({ Size: udim2FromOffset(160, 100), Visible: false });
  trackNode(panel);
  vi.spyOn(panel.unsafeElement, 'getBoundingClientRect').mockImplementation(
    () => new DOMRect(panel.Position.X.Offset, panel.Position.Y.Offset, 160, 100),
  );

  const first = createTextButton({ Text: 'Copy' });
  first.Parent = panel;

  const last = createTextButton({ Text: 'Export' });
  last.Parent = panel;

  const outside = createTextButton({ Text: 'Outside' });
  outside.Parent = root;

  const bind = (options: PopoverOptions = {}) => {
    const dispose = bindPopover(target, panel, options);
    const layer = panel.Parent as ScreenGui;

    return { dispose, layer };
  };

  return { root, target, panel, first, last, outside, bind };
};

describe('popovers', () => {
  it('opens hover content after delay and keeps buttons usable across the gap', () => {
    const { target, panel, first, bind } = fixture();
    const clicked = vi.fn();
    first.onClick(clicked);

    const { layer } = bind({ openOn: 'hover' });
    pointer(target.unsafeElement, 'pointerenter');
    vi.advanceTimersByTime(149);
    expect(layer.Enabled).toBe(false);
    vi.advanceTimersByTime(1);
    expect(layer.Enabled).toBe(true);
    expect(panel.Position).toEqual(udim2FromOffset(170, 252));
    expect(target.unsafeElement.getAttribute('aria-expanded')).toBe('true');
    expect(target.unsafeElement.getAttribute('aria-controls')).toBe(panel.unsafeElement.id);
    expect(panel.unsafeElement.getAttribute('role')).toBe('group');
    expect(target.unsafeElement.hasAttribute('aria-describedby')).toBe(false);
    pointer(target.unsafeElement, 'pointerleave');
    vi.advanceTimersByTime(40);
    pointer(panel.unsafeElement, 'pointerenter');
    vi.advanceTimersByTime(1000);
    expect(layer.Enabled).toBe(true);
    first.unsafeElement.click();
    expect(clicked).toHaveBeenCalledOnce();
    pointer(panel.unsafeElement, 'pointerleave');
    vi.advanceTimersByTime(80);
    expect(layer.Enabled).toBe(false);
  });

  it('cancels early hover exits and ignores touch hover while allowing touch clicks', () => {
    const { target, bind } = fixture();
    const { layer } = bind({ openOn: 'hover' });
    pointer(target.unsafeElement, 'pointerenter');
    pointer(target.unsafeElement, 'pointerleave');
    vi.advanceTimersByTime(1000);
    expect(layer.Enabled).toBe(false);
    pointer(target.unsafeElement, 'pointerenter', 'touch');
    vi.advanceTimersByTime(1000);
    expect(layer.Enabled).toBe(false);
    target.unsafeElement.click();
    expect(layer.Enabled).toBe(true);
  });

  it('honors a new hover delay after a click supersedes the first one', () => {
    const { target, bind } = fixture();
    const { layer } = bind({ openOn: 'hover', delay: 150 });
    const trigger = target.unsafeElement;
    pointer(trigger, 'pointerenter');
    trigger.click();
    expect(layer.Enabled).toBe(true);

    vi.advanceTimersByTime(100);
    trigger.click();
    pointer(trigger, 'pointerleave');
    pointer(trigger, 'pointerenter');

    vi.advanceTimersByTime(149);
    expect(layer.Enabled).toBe(false);
    vi.advanceTimersByTime(1);
    expect(layer.Enabled).toBe(true);
  });

  it('defaults to click and toggles independently of hover or focus', () => {
    const { target, bind } = fixture();
    const { layer } = bind();
    pointer(target.unsafeElement, 'pointerenter');
    target.unsafeElement.focus();
    vi.advanceTimersByTime(1000);
    expect(layer.Enabled).toBe(false);
    target.unsafeElement.click();
    expect(layer.Enabled).toBe(true);
    target.unsafeElement.click();
    expect(layer.Enabled).toBe(false);
    target.unsafeElement.click();
    expect(layer.Enabled).toBe(true);
  });

  it('opens on focus in hover mode and preserves focus moving into the panel', () => {
    const { target, first, outside, bind } = fixture();
    const { layer } = bind({ openOn: 'hover' });
    target.unsafeElement.focus();
    expect(layer.Enabled).toBe(true);
    first.unsafeElement.focus();
    vi.advanceTimersByTime(1000);
    expect(layer.Enabled).toBe(true);
    outside.unsafeElement.focus();
    vi.advanceTimersByTime(80);
    expect(layer.Enabled).toBe(false);
  });

  it('enters controls with ArrowDown or Tab and restores trigger focus on Escape', () => {
    const { target, first, bind } = fixture();
    const { layer } = bind();
    target.unsafeElement.focus();
    expect(key(target.unsafeElement, 'ArrowDown').defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first.unsafeElement);
    expect(layer.Enabled).toBe(true);
    key(first.unsafeElement, 'Tab', true);
    expect(document.activeElement).toBe(target.unsafeElement);
    key(target.unsafeElement, 'Tab');
    expect(document.activeElement).toBe(first.unsafeElement);
    expect(key(first.unsafeElement, 'Escape').defaultPrevented).toBe(true);
    expect(layer.Enabled).toBe(false);
    expect(document.activeElement).toBe(target.unsafeElement);
    expect(target.unsafeElement.getAttribute('aria-expanded')).toBe('false');
  });

  it('dismisses outside pointer presses and pending hover with Escape', () => {
    const { target, first, outside, bind } = fixture();
    const { layer } = bind({ openOn: 'hover' });
    target.unsafeElement.click();
    pointer(first.unsafeElement, 'pointerdown');
    expect(layer.Enabled).toBe(true);
    pointer(outside.unsafeElement, 'pointerdown');
    expect(layer.Enabled).toBe(false);
    pointer(target.unsafeElement, 'pointerenter');
    key(target.unsafeElement, 'Escape');
    vi.advanceTimersByTime(1000);
    expect(layer.Enabled).toBe(false);
    pointer(target.unsafeElement, 'pointerleave');
    pointer(target.unsafeElement, 'pointerenter');
    vi.advanceTimersByTime(150);
    expect(layer.Enabled).toBe(true);
  });

  it('dismisses visible panels in reverse opening order', () => {
    const first = fixture();
    const second = fixture();
    const earlierBinding = first.bind();
    const laterBinding = second.bind();

    second.target.unsafeElement.click();
    first.target.unsafeElement.click();

    key(first.target.unsafeElement, 'Escape');
    expect(earlierBinding.layer.Enabled).toBe(false);
    expect(laterBinding.layer.Enabled).toBe(true);

    key(first.target.unsafeElement, 'Escape');
    expect(laterBinding.layer.Enabled).toBe(false);
  });

  it('lets Escape reach another panel while the dismissed trigger stays hovered', () => {
    const clickPanel = fixture();
    const hoverPanel = fixture();
    const click = clickPanel.bind();
    const hover = hoverPanel.bind({ openOn: 'hover', delay: 0 });

    clickPanel.target.unsafeElement.click();
    pointer(hoverPanel.target.unsafeElement, 'pointerenter');
    key(hoverPanel.target.unsafeElement, 'Escape');
    expect(hover.layer.Enabled).toBe(false);
    expect(click.layer.Enabled).toBe(true);

    key(hoverPanel.target.unsafeElement, 'Escape');
    expect(click.layer.Enabled).toBe(false);
  });

  it('preserves outside focus set by a hide hook during Escape', () => {
    const { target, first, outside, bind } = fixture();
    const { layer } = bind({ onHide: () => outside.focus() });
    target.focus();
    key(target.unsafeElement, 'ArrowDown');
    expect(document.activeElement).toBe(first.unsafeElement);

    key(first.unsafeElement, 'Escape');

    expect(layer.Enabled).toBe(false);
    expect(document.activeElement).toBe(outside.unsafeElement);
  });

  it('removes already registered events when document keyboard registration fails', () => {
    const { target, panel, bind } = fixture();
    const failure = new Error('Document key registration failed');
    const addEventListener = document.addEventListener.bind(document);
    const registration = vi
      .spyOn(document, 'addEventListener')
      .mockImplementation((type, listener, options) => {
        if (type === 'keydown') {
          throw failure;
        }

        addEventListener(type, listener, options);
      });

    expect(() => bind()).toThrow(failure);
    registration.mockRestore();

    expect(key(target.unsafeElement, 'ArrowDown').defaultPrevented).toBe(false);
    expect(target.unsafeElement.hasAttribute('aria-expanded')).toBe(false);
    expect(panel.Parent).toBeUndefined();
  });

  it('restores caller-owned content and accessibility attributes on disposal', () => {
    const { target, panel, bind } = fixture();

    const position = panel.Position,
      anchor = vector2(0.5, 0.5);

    panel.AnchorPoint = anchor;
    panel.unsafeElement.id = 'actions-panel';
    panel.unsafeElement.setAttribute('role', 'region');
    panel.unsafeElement.style.setProperty('pointer-events', 'none', 'important');
    target.unsafeElement.setAttribute('aria-controls', 'other');
    target.unsafeElement.setAttribute('aria-expanded', 'mixed');

    const { layer, dispose } = bind();
    target.unsafeElement.click();
    dispose();
    dispose();
    expect(layer.isDestroyed()).toBe(true);
    expect(panel.isDestroyed()).toBe(false);
    expect(panel.Parent).toBeUndefined();
    expect(panel.Visible).toBe(false);
    expect(panel.Position).toEqual(position);
    expect(panel.AnchorPoint).toEqual(anchor);
    expect(panel.unsafeElement.id).toBe('actions-panel');
    expect(panel.unsafeElement.getAttribute('role')).toBe('region');
    expect(panel.unsafeElement.style.getPropertyValue('pointer-events')).toBe('none');
    expect(panel.unsafeElement.style.getPropertyPriority('pointer-events')).toBe('important');
    expect(target.unsafeElement.getAttribute('aria-controls')).toBe('other');
    expect(target.unsafeElement.getAttribute('aria-expanded')).toBe('mixed');
  });

  it('restores caller content if a property observer destroys the trigger during setup', () => {
    const { target, panel, bind } = fixture();
    const position = udim2FromOffset(15, 25);
    panel.Position = position;
    panel.unsafeElement.id = 'caller-panel';
    panel.onPropertyChanged('Visible', (shown) => {
      if (shown) {
        target.destroy();
      }
    });

    expect(() => bind()).toThrow(/destroyed/);

    expect(panel.isDestroyed()).toBe(false);
    expect(panel.Parent).toBeUndefined();
    expect(panel.Visible).toBe(false);
    expect(panel.Position).toEqual(position);
    expect(panel.unsafeElement.id).toBe('caller-panel');
    expect(panel.unsafeElement.isConnected).toBe(false);
    expect(target.unsafeElement.hasAttribute('aria-controls')).toBe(false);
  });

  it.each(['target', 'content'])('releases the binding when %s is destroyed', (owner) => {
    const { target, panel, bind } = fixture();
    const { layer } = bind();
    target.unsafeElement.click();
    (owner === 'target' ? target : panel).destroy();
    expect(layer.isDestroyed()).toBe(true);
    expect(target.unsafeElement.hasAttribute('aria-controls')).toBe(false);

    if (owner === 'target') {
      expect(panel.isDestroyed()).toBe(false);
    }
  });

  it('validates interactive content and options before changing caller-owned state', () => {
    const { target, panel } = fixture();
    expect(() => bindTooltip(target, panel)).toThrow(/non-interactive/);
    expect(() => bindPopover(target, panel, { delay: -1 })).toThrow(/delay/);

    const other = document.implementation.createHTMLDocument();
    const foreign = createFrame({}, { ownerDocument: other });
    trackNode(foreign);
    expect(() => bindPopover(target, foreign)).toThrow(/target document/);
    expect(panel.Parent).toBeUndefined();
    expect(panel.Visible).toBe(false);
  });
});

describe('floating panel transitions', () => {
  it('springs opacity and retains momentum when its goal reverses', async () => {
    vi.stubGlobal('matchMedia', () => ({ matches: false }));

    const { target, bind } = fixture();
    const { layer } = bind();
    target.unsafeElement.click();
    expect(layer.unsafeElement.style.opacity).toBe('0');
    clock.advance(75);

    const openingOpacity = layer.unsafeElement.style.opacity;
    expect(Number(openingOpacity)).toBeGreaterThan(0);
    expect(Number(openingOpacity)).toBeLessThan(1);
    target.unsafeElement.click();
    expect(layer.unsafeElement.style.opacity).toBe(openingOpacity);
    clock.advance(1);
    expect(Number(layer.unsafeElement.style.opacity)).toBeGreaterThan(Number(openingOpacity));
    clock.advance(60);

    const closingOpacity = layer.unsafeElement.style.opacity;
    expect(Number(closingOpacity)).toBeLessThan(Number(openingOpacity));
    target.unsafeElement.click();
    expect(layer.unsafeElement.style.opacity).toBe(closingOpacity);
    clock.advance(1);
    expect(Number(layer.unsafeElement.style.opacity)).toBeLessThan(Number(closingOpacity));
    clock.advance(400);
    await Promise.resolve();
    expect(layer.unsafeElement.style.opacity).toBe('1');
    target.unsafeElement.click();
    clock.advance(400);
    await Promise.resolve();
    expect(layer.Enabled).toBe(false);
  });

  it('skips default fades under reduced motion', () => {
    const { target, bind } = fixture();
    const { layer } = bind();
    target.unsafeElement.click();
    expect(layer.unsafeElement.style.opacity).toBe('1');
    target.unsafeElement.click();
    expect(layer.Enabled).toBe(false);
  });

  it.each(['tooltip', 'popover'])(
    'runs custom hooks with visible %s content and waits for hide completion',
    async (kind) => {
      const { target, panel } = fixture();
      const hide = deferred();
      let showSignal!: AbortSignal;
      let hideSignal!: AbortSignal;

      const onShow = vi.fn(({ content, signal }: FloatingPanelContext) => {
        expect(content).toBe(panel);
        expect((panel.Parent as ScreenGui).Enabled).toBe(true);
        showSignal = signal;
      });

      const onHide = vi.fn(({ signal }: FloatingPanelContext) => {
        hideSignal = signal;

        return hide.promise;
      });

      if (kind === 'tooltip') {
        panel.getChildren().forEach((child) => child.destroy());
        bindTooltip(target, panel, { followCursor: true, delay: 0, onShow, onHide });
        pointer(target.unsafeElement, 'pointerenter');
      } else {
        bindPopover(target, panel, { onShow, onHide });
        target.unsafeElement.click();
      }

      const layer = panel.Parent as ScreenGui;
      expect(onShow).toHaveBeenCalledOnce();

      if (kind === 'tooltip') {
        pointer(target.unsafeElement, 'pointerleave');
      } else {
        target.unsafeElement.click();
      }

      expect(onHide).toHaveBeenCalledOnce();
      expect(showSignal.aborted).toBe(true);
      expect(layer.Enabled).toBe(true);
      expect(hideSignal.aborted).toBe(false);
      hide.resolve();
      await Promise.resolve();
      expect(layer.Enabled).toBe(false);
      expect(hideSignal.aborted).toBe(true);
    },
  );

  it('aborts superseded promises and ignores stale hide completion after reopening', async () => {
    const { target, bind } = fixture();
    const hidden = deferred();
    let signal!: AbortSignal;
    const onShow = vi.fn();

    const onHide = vi.fn((context: FloatingPanelContext) => {
      signal = context.signal;

      return hidden.promise;
    });

    const { layer } = bind({ onShow, onHide });
    target.unsafeElement.click();
    target.unsafeElement.click();
    expect(layer.Enabled).toBe(true);
    target.unsafeElement.click();
    expect(signal.aborted).toBe(true);
    expect(onShow).toHaveBeenCalledTimes(2);
    hidden.resolve();
    await Promise.resolve();
    expect(layer.Enabled).toBe(true);
  });

  it('keeps an opening requested by the previous show hook’s abort callback', () => {
    const { target, bind } = fixture();
    const onShow = vi.fn<(context: FloatingPanelContext) => void>();
    onShow.mockImplementationOnce(({ signal }) => {
      signal.addEventListener(
        'abort',
        () => target.unsafeElement.dispatchEvent(new MouseEvent('click', { bubbles: true })),
        { once: true },
      );
    });
    const onHide = vi.fn();
    const { layer } = bind({ onShow, onHide });

    target.unsafeElement.click();
    target.unsafeElement.click();

    expect(onShow).toHaveBeenCalledTimes(2);
    expect(onHide).not.toHaveBeenCalled();
    expect(layer.Enabled).toBe(true);
    expect(target.unsafeElement.getAttribute('aria-expanded')).toBe('true');
  });

  it('does not start a hide hook after the previous hook’s abort callback disposes the binding', () => {
    const { target, bind } = fixture();
    const onHide = vi.fn();
    const { layer, dispose } = bind({
      onShow: ({ signal }) => signal.addEventListener('abort', dispose, { once: true }),
      onHide,
    });

    target.unsafeElement.click();
    target.unsafeElement.click();

    expect(layer.isDestroyed()).toBe(true);
    expect(onHide).not.toHaveBeenCalled();
    expect(target.unsafeElement.hasAttribute('aria-expanded')).toBe(false);
  });

  it('lets the completed hide hook’s abort callback reopen the panel', async () => {
    const { target, bind } = fixture();
    const hidden = deferred();
    const { layer } = bind({
      onShow: () => {},
      onHide: ({ signal }) => {
        signal.addEventListener('abort', () => target.unsafeElement.click(), { once: true });

        return hidden.promise;
      },
    });

    target.unsafeElement.click();
    target.unsafeElement.click();
    hidden.resolve();
    await Promise.resolve();

    expect(layer.Enabled).toBe(true);
    expect(target.unsafeElement.getAttribute('aria-expanded')).toBe('true');
  });

  it('aborts an unresolved show hook on hide and an unresolved hide hook on disposal', async () => {
    const { target, bind } = fixture();

    const showing = deferred(),
      hiding = deferred();

    let showSignal!: AbortSignal, hideSignal!: AbortSignal;

    const { layer, dispose } = bind({
      onShow: ({ signal }) => {
        showSignal = signal;

        return showing.promise;
      },

      onHide: ({ signal }) => {
        hideSignal = signal;

        return hiding.promise;
      },
    });

    target.unsafeElement.click();
    target.unsafeElement.click();
    expect(showSignal.aborted).toBe(true);
    dispose();
    expect(hideSignal.aborted).toBe(true);
    expect(layer.isDestroyed()).toBe(true);
    showing.resolve();
    hiding.resolve();
    await Promise.resolve();
  });

  it('restores visibility before reopening when a hide hook changed it', () => {
    const { target, panel, bind } = fixture();

    const onShow = vi.fn(({ content }: FloatingPanelContext) => {
      expect(content.Visible).toBe(true);
    });

    bind({
      onShow,

      onHide: ({ content }) => {
        content.Visible = false;
      },
    });
    target.unsafeElement.click();
    target.unsafeElement.click();
    target.unsafeElement.click();
    expect(panel.Visible).toBe(true);
    expect(onShow).toHaveBeenCalledTimes(2);
  });

  it('ignores rejection from an aborted hook after disposal', async () => {
    const logger = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { target, bind } = fixture();
    const pending = deferred();
    const { dispose } = bind({ onShow: () => pending.promise });
    target.unsafeElement.click();
    dispose();
    pending.reject(new Error('Animation aborted'));
    await Promise.resolve();
    expect(logger).not.toHaveBeenCalled();
  });

  it('aborts a pending hide and removes its overlay when the trigger is unmounted', () => {
    const { root, target, panel, bind } = fixture();
    const pending = deferred();
    let signal!: AbortSignal;

    const { layer } = bind({
      onHide: (context) => {
        signal = context.signal;

        return pending.promise;
      },
    });

    target.unsafeElement.click();
    target.unsafeElement.click();
    root.unmount();
    clock.advance();
    expect(layer.Enabled).toBe(false);
    expect(signal.aborted).toBe(true);
    expect(panel.isDestroyed()).toBe(false);
  });

  it.each(['throw', 'reject'])(
    'reports a failed hide hook (%s) and closes without leaving a stuck panel',
    async (failure) => {
      const logger = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const { target, bind } = fixture();
      const error = new Error('Animation failed');

      const { layer } = bind({
        onHide: () => {
          if (failure === 'throw') {
            throw error;
          }

          return Promise.reject(error);
        },
      });

      target.unsafeElement.click();
      target.unsafeElement.click();
      await Promise.resolve();
      expect(layer.Enabled).toBe(false);
      expect(logger).toHaveBeenCalledWith('Floating panel animation hook failed.', error);
      target.unsafeElement.click();
      expect(layer.Enabled).toBe(true);
    },
  );
});
