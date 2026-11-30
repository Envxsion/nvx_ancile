/**
 * CMP1c: a canvas (or an HTML artifact) the model did not style looks like NVX Ancile. The house style is a
 * stylesheet of `:where()` rules (weightless, so a page's own rule always wins) over a palette of `--a-*` custom
 * properties read from the Aperture tokens of the world; a page can read the same names; and when the world flips
 * the new palette is posted to the running frame, so a simulation keeps its state. Nothing here touches the sandbox
 * or the policy.
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ARTIFACT_SANDBOX, ArtifactFrame, frameTheme } from '../src/artifacts/ArtifactFrame';
import { artifactCsp, buildArtifactDocument } from '../src/artifacts/document';
import { HOUSE_STYLE, PALETTE, paletteDeclarations, readPalette } from '../src/artifacts/houseStyle';

const theme = {
  scheme: 'dark' as const,
  bg: '#101010',
  fg: '#eeeeee',
  mute: '#888888',
  edge: '#333333',
  font: 'sans-serif',
  mono: 'monospace',
};
const doc = (type: 'html' | 'svg' | 'mermaid', over: Record<string, unknown> = {}) =>
  buildArtifactDocument({
    type,
    content: '<p>x</p>',
    nonce: 'abcdef123456',
    allowNetwork: false,
    theme: { ...theme, ...over },
    runtime: { mermaid: 'var mermaid={}' },
  });

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute('style');
  document.documentElement.removeAttribute('data-theme');
});

describe('house style: what the sheet is', () => {
  it('is all weightless :where() rules, so a page that styles itself always wins', () => {
    const rules = HOUSE_STYLE.split('\n')
      .flatMap((l) => l.split('}'))
      .map((r) => r.trim())
      .filter(Boolean);
    expect(rules.length).toBeGreaterThan(30);
    for (const r of rules) expect(r, r).toMatch(/^(:where\(|::selection)/);
    // The one rule that keeps a little weight is the focus ring: a page may restyle it, but not lose it by accident.
    const withWeight = rules.filter((r) => /\)(?::[a-z-]+)+$/.test(r.split('{')[0] ?? ''));
    expect(withWeight).toHaveLength(1);
    expect(withWeight[0]).toContain(':focus-visible');
  });

  it('has no colour of its own: every colour is one of the palette roles', () => {
    expect(HOUSE_STYLE).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(HOUSE_STYLE).not.toMatch(/\b(?:rgba?|hsla?|oklch)\(/);
    const used = new Set([...HOUSE_STYLE.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]));
    expect(used.size).toBeGreaterThan(8);
    for (const v of used) expect(Object.keys(PALETTE), v).toContain(v);
  });

  it('styles the bare tags a model leaves: headings, text, buttons, inputs, sliders, tables, canvas and svg', () => {
    for (const sel of [
      'h1',
      'p',
      'button',
      'input',
      'select',
      'textarea',
      'input[type=range]',
      'table',
      'th',
      'canvas',
      'svg',
      'pre',
      'a',
      'hr',
    ])
      expect(HOUSE_STYLE, sel).toContain(sel);
    expect(HOUSE_STYLE).toContain('scrollbar-width');
    expect(HOUSE_STYLE).toContain(':focus-visible');
    // Violet is for focus and the primary button: nothing else reads the signal.
    const signal = HOUSE_STYLE.split('\n').filter((l) => l.includes('--a-signal'));
    for (const l of signal) expect(l, l).toMatch(/focus-visible|accent-color|selection|primary|::selection/);
  });
});

describe('house style: in the document', () => {
  it('puts the palette on :root and the sheet in an html page, not in svg or mermaid', () => {
    const h = doc('html', { vars: { '--a-ink': 'rgb(1 2 3)', '--a-signal': 'rgb(88 62 210)' } });
    expect(h).toContain('--a-ink:rgb(1 2 3)');
    expect(h).toContain('--a-signal:rgb(88 62 210)');
    expect(h).toContain(':where(button,[type=button]');
    for (const t of ['svg', 'mermaid'] as const) {
      const d = doc(t);
      expect(d).toContain('--a-ink:');
      expect(d).not.toContain(':where(button');
    }
  });

  it('a theme with no palette still gets every role, from the old colours', () => {
    const h = doc('html');
    for (const role of Object.keys(PALETTE)) expect(h, role).toContain(`${role}:`);
    expect(h).toContain('--a-surface:#101010');
    expect(h).toContain('--a-ink:#eeeeee');
  });

  it('keeps a value that is not a colour out of the sheet, and leaves the policy and the sandbox as they were', () => {
    const decl = paletteDeclarations({ '--a-ink': 'red;}</style><script>x()</script>' });
    expect(decl).not.toMatch(/[<>{}]/);
    expect(decl.split(';').every((p) => /^--a-[a-z0-9-]+:/.test(p))).toBe(true);
    const h = doc('html');
    expect(h).toContain(artifactCsp('html', false).replace(/"/g, '&quot;'));
    expect(ARTIFACT_SANDBOX).toBe('allow-scripts');
  });

  it('listens only for a theme message from its parent, with its nonce, and only for --a-* names', () => {
    const h = doc('html');
    expect(h).toMatch(/d\.kind !== ["']theme["']/);
    expect(h).toContain('e.source !== window.parent');
    expect(h).toContain('d.nonce !== nonce');
    expect(h).toContain('/^--a-[a-z0-9-]{1,24}$/');
  });

  it('reads every role from the world it is shown in, and falls back to the system where a token is missing', () => {
    document.documentElement.style.setProperty('--ink', 'rgb(10 20 30)');
    document.documentElement.style.setProperty('--signal', 'rgb(88 62 210)');
    const p = readPalette(getComputedStyle(document.documentElement));
    expect(Object.keys(p).sort()).toEqual(Object.keys(PALETTE).sort());
    expect(p['--a-ink']).toBe('rgb(10 20 30)');
    expect(p['--a-signal']).toBe('rgb(88 62 210)');
    expect(p['--a-radius']).toBe('8px');
    expect(frameTheme().vars?.['--a-ink']).toBe('rgb(10 20 30)');
  });
});

describe('house style: following the world while the page runs', () => {
  it('posts the new palette to the open frame when Day and Night flip, and not when nothing changed', async () => {
    document.documentElement.style.setProperty('--ink', 'rgb(240 240 240)');
    document.documentElement.setAttribute('data-theme', 'dark');
    render(<ArtifactFrame type="html" content="<p>x</p>" title="Live" allowNetwork={false} />);
    const frame = (await screen.findByTitle('Live')) as HTMLIFrameElement;
    const post = vi.fn();
    const win = frame.contentWindow as Window;
    win.postMessage = post;
    document.documentElement.setAttribute('data-theme', 'dark');
    document.documentElement.style.setProperty('--ink', 'rgb(240 240 240)');
    await new Promise((r) => setTimeout(r, 250));
    expect(post).not.toHaveBeenCalled();

    document.documentElement.setAttribute('data-theme', 'light');
    document.documentElement.style.setProperty('--ink', 'rgb(20 20 20)');
    await waitFor(() => expect(post).toHaveBeenCalledTimes(1));
    const [msg, target] = post.mock.calls[0] as [Record<string, unknown>, string];
    expect(target).toBe('*');
    expect(msg).toMatchObject({ channel: 'nvx-ancile-artifact', kind: 'theme', scheme: 'light' });
    expect(typeof msg.nonce).toBe('string');
    expect((msg.vars as Record<string, string>)['--a-ink']).toBe('rgb(20 20 20)');
  });
});
