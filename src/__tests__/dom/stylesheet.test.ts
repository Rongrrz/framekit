import { createScreenGui, createTextButton, installFrameKitStyles } from 'framekit';
import { describe, expect, it } from 'vitest';

describe('shared stylesheet installation', () => {
  it('installs one nonce-authorized stylesheet before factories run', () => {
    const ownerDocument = document.implementation.createHTMLDocument();
    const options = { ownerDocument, nonce: 'server-generated-nonce' };

    installFrameKitStyles(options);

    const button = createTextButton({}, { ownerDocument });
    installFrameKitStyles(options);

    const styles = ownerDocument.querySelectorAll<HTMLStyleElement>('[data-framekit-styles]');

    expect(styles).toHaveLength(1);
    expect(styles[0]?.nonce).toBe(options.nonce);
    expect(styles[0]?.textContent).toContain('::placeholder');
    expect(styles[0]?.textContent).toContain('::-webkit-scrollbar');
    expect(() => installFrameKitStyles({ ownerDocument, nonce: 'different' })).toThrow(
      /before creating nodes/,
    );

    button.destroy();
  });

  it('reinstalls a stylesheet that was removed instead of trusting stale installation state', () => {
    const ownerDocument = document.implementation.createHTMLDocument();

    installFrameKitStyles({ ownerDocument });
    ownerDocument.querySelector('[data-framekit-styles]')!.remove();
    installFrameKitStyles({ ownerDocument });

    expect(ownerDocument.querySelectorAll('[data-framekit-styles]')).toHaveLength(1);
  });

  it('mounts multiple GUIs in a shadow root with one nonce-authorized stylesheet', () => {
    const ownerDocument = document.implementation.createHTMLDocument();
    const nonce = 'server-generated-nonce';
    installFrameKitStyles({ ownerDocument, nonce });
    const host = ownerDocument.createElement('div');
    const shadow = host.attachShadow({ mode: 'closed' });
    const mount = ownerDocument.createElement('div');
    ownerDocument.body.append(host);
    shadow.append(mount);
    const first = createScreenGui({}, { ownerDocument });
    const second = createScreenGui({}, { ownerDocument });

    first.mount(mount);
    second.mount(mount);

    const styles = shadow.querySelectorAll<HTMLStyleElement>('style');
    expect(styles).toHaveLength(1);
    expect(styles[0]?.nonce).toBe(nonce);
    first.destroy();
    second.destroy();
  });
});
