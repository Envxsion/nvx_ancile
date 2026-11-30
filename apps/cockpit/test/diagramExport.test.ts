/**
 * DI1: export. The same diagram leaves as SVG, PNG or one page: every label is there as text, nothing a model
 * wrote becomes markup, the page carries no script and allows nothing from outside, and a person's nudges and
 * the colours in force are in what is saved.
 */
import { checkDiagram, type DiagramSpec } from '@nvx/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { esc, exportPage, exportPng, exportSvg, fileStem, isRtl, readPalette } from '../src/diagrams/export';
import { applyNudges, layoutDiagram } from '../src/diagrams/layout';

afterEach(() => vi.unstubAllGlobals());

const spec = (over: Record<string, unknown> = {}): DiagramSpec => {
  const c = checkDiagram({
    title: 'Where a "message" goes <fast>',
    commit: 'abcdef1234567',
    nodes: [
      {
        id: 'web',
        label: 'Cockpit',
        kind: 'service',
        group: 'ui',
        evidence: { file: 'apps/cockpit/src/main.tsx', line: 12, end_line: 20 },
      },
      { id: 'core', label: 'Core & gateway', kind: 'service' },
      { id: 'db', label: 'שלום', kind: 'store' },
    ],
    links: [
      { from: 'web', to: 'core', kind: 'calls', label: 'a < b' },
      { from: 'core', to: 'db', kind: 'fallback' },
    ],
    groups: [{ id: 'ui', label: 'Browser' }],
    ...over,
  });
  if (!c.ok) throw new Error(JSON.stringify(c.problems));
  return c.spec;
};

describe('SVG', () => {
  it('draws every label as text, in the size and kind weights of the screen', async () => {
    const s = spec();
    const placed = await layoutDiagram(s);
    const svg = exportSvg(placed, s);
    expect(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true);
    expect(svg).toContain(`viewBox="0 0 ${Math.ceil(placed.width)} ${Math.ceil(placed.height)}"`);
    for (const label of ['Cockpit', 'Browser', 'שלום']) expect(svg).toContain(label);
    // One box per node and group, and one line per link.
    expect(svg.match(/<path d="M \d/g)).toHaveLength(2);
    expect(svg).toContain('stroke-width="2.25"'); // service
    expect(svg).toContain('stroke-dasharray="6 4"'); // the fallback link
    expect(svg).toContain('marker-end="url(#arrow)"');
  });

  it('writes text as text: angle brackets, ampersands and quotes cannot become markup', async () => {
    const s = spec();
    const svg = exportSvg(await layoutDiagram(s), s);
    expect(svg).toContain('Core &amp; gateway');
    expect(svg).toContain('a &lt; b');
    expect(svg).toContain('Where a &quot;message&quot; goes &lt;fast&gt;');
    // Parsed back, no element came from a label.
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    expect(doc.querySelector('parsererror')).toBeNull();
    expect(doc.querySelector('fast, b, script, img')).toBeNull();
    expect(doc.querySelector('title')?.textContent).toBe('Where a "message" goes <fast>');
  });

  it('strips control characters and direction overrides from what it writes', () => {
    expect(esc('a\u0007b\u202ec<')).toBe('abc&lt;');
  });

  it('reads a line that starts in Hebrew or Arabic as right to left', async () => {
    expect(isRtl('שלום')).toBe(true);
    expect(isRtl('مرحبا')).toBe(true);
    expect(isRtl('Hello')).toBe(false);
    expect(isRtl('123 שלום')).toBe(true);
    const s = spec();
    expect(exportSvg(await layoutDiagram(s), s)).toContain('direction="rtl"');
  });

  it('draws a nudged node where the person left it', async () => {
    const s = spec();
    const placed = await layoutDiagram(s);
    const at = (svg: string, label: string) =>
      Number(new RegExp(`<text x="([\\d.]+)"[^>]*>${label}</text>`).exec(svg)?.[1]);
    const moved = applyNudges(placed, { core: { dx: 50, dy: 0 } });
    expect(at(exportSvg(moved, s), 'Core &amp; gateway')).toBeCloseTo(
      at(exportSvg(placed, s), 'Core &amp; gateway') + 50,
      1,
    );
  });

  it('uses the colours it is given, so the file looks as the screen does in Day or Night', async () => {
    const s = spec();
    const placed = await layoutDiagram(s);
    const night = {
      ground: 'rgb(11 13 18)',
      surface: 'rgb(20 23 30)',
      well: 'rgb(16 18 24)',
      ink: 'rgb(235 238 245)',
      ink2: 'rgb(180 185 200)',
      ink3: 'rgb(130 135 150)',
      hair: 'rgb(60 64 78)',
    };
    const svg = exportSvg(placed, s, night);
    expect(svg).toContain('fill="rgb(11 13 18)"');
    expect(svg).toContain('fill="rgb(235 238 245)"');
    expect(svg).not.toContain('whitesmoke');
  });

  it('reads the palette from the tokens in force', () => {
    document.documentElement.style.setProperty('--ink', 'rgb(1 2 3)');
    document.documentElement.style.setProperty('--hair-2', 'rgb(9 9 9)');
    const p = readPalette();
    expect(p.ink).toBe('rgb(1 2 3)');
    expect(p.hair).toBe('rgb(9 9 9)');
    document.documentElement.style.removeProperty('--ink');
    document.documentElement.style.removeProperty('--hair-2');
  });
});

describe('one self-contained page', () => {
  it('has no script, allows nothing from outside, and carries the picture, the evidence and the links as a list', async () => {
    const s = spec();
    const html = exportPage(await layoutDiagram(s), s);
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain("default-src 'none'");
    expect(html).not.toMatch(/<script|<link|<iframe|<img/i);
    // The only address in it is the SVG namespace, a name that loads nothing.
    expect(html.replace('http://www.w3.org/2000/svg', '')).not.toMatch(/https?:\/\//i);
    expect(html).toContain('<svg ');
    expect(html).toContain('apps/cockpit/src/main.tsx:12-20 @ abcdef123456');
    expect(html).toContain('Cockpit calls Core &amp; gateway (a &lt; b)');
    const doc = new DOMParser().parseFromString(html, 'text/html');
    expect(doc.title).toBe('Where a "message" goes <fast>');
    expect(doc.querySelectorAll('script')).toHaveLength(0);
  });
});

describe('names and PNG', () => {
  it('names a file from the title: letters, digits and hyphens', () => {
    expect(fileStem('Where a "message" goes <fast>')).toBe('where-a-message-goes-fast');
    expect(fileStem('///')).toBe('diagram');
    expect(fileStem('x'.repeat(200)).length).toBe(60);
  });

  it('draws the svg onto a canvas at twice the size and answers a PNG', async () => {
    const drawn: number[][] = [];
    class FakeImage {
      decoding = '';
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        queueMicrotask(() => this.onload?.());
      }
    }
    vi.stubGlobal('Image', FakeImage);
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined });
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ({ drawImage: (_i: unknown, ...a: number[]) => drawn.push(a) }),
      toBlob: (cb: (b: Blob | null) => void, type: string) => cb(new Blob(['png'], { type })),
    };
    vi.spyOn(document, 'createElement').mockReturnValue(canvas as never);
    const blob = await exportPng('<svg/>', 400, 300);
    expect(blob.type).toBe('image/png');
    expect([canvas.width, canvas.height]).toEqual([800, 600]);
    expect(drawn[0]).toEqual([0, 0, 800, 600]);
  });

  it('says in words when the browser cannot draw it', async () => {
    class BrokenImage {
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      set src(_v: string) {
        queueMicrotask(() => this.onerror?.());
      }
    }
    vi.stubGlobal('Image', BrokenImage);
    vi.stubGlobal('URL', { createObjectURL: () => 'blob:x', revokeObjectURL: () => undefined });
    await expect(exportPng('<svg/>', 10, 10)).rejects.toThrow(
      'The browser could not draw this diagram as an image.',
    );
  });
});
