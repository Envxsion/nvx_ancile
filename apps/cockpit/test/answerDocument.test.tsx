/**
 * PX2: an answer is set like a document. Mounts a long answer as the thread does (Message ->
 * Parts -> Markdown) and checks the shapes a model uses reach the page as the elements the
 * stylesheet addresses, then checks the stylesheet gives each its own look: a heading scale,
 * bold in the strong ink, real bullets, nested lists, quiet quotes and scrolling tables.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});
vi.mock('@tanstack/react-router', async (importOriginal) => {
  const real = await importOriginal<typeof import('@tanstack/react-router')>();
  return {
    ...real,
    useNavigate: () => vi.fn(),
    Link: ({ children, to }: { children: ReactNode; to: string }) => <a href={to}>{children}</a>,
  };
});

import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import type { MessageView } from '../src/lib/types';
import { useUi } from '../src/state/ui';
import { Message } from '../src/thread/Message';

const ANSWER = [
  '# Storage quote comparison',
  'Both quotes meet the **2 MWh** requirement, with *different* delivery.',
  '## What each supplier offers',
  '- **Northline** quotes the NA-280:\n  - Capacity holds at 88%\n  - Delivery in 14 weeks\n- **Harbour Energy** quotes the HX-300',
  '### Next steps',
  '1. Ask for the cycle cap.\n2. Check the grid connection.',
  '#### Cost at a glance',
  '| Supplier | Price |\n| --- | --- |\n| Northline | $412,000 |\n| Harbour | $448,500 |',
  '> The warranty matters more than the price.',
  '---',
  'Run `sources.read` for the figures.',
].join('\n\n');

const view = (): MessageView => ({
  id: 'a1',
  parentId: 'u1',
  role: 'assistant',
  blocks: [],
  parts: [{ type: 'text', text: ANSWER }],
  modelId: null,
  createdAt: new Date().toISOString(),
  status: 'complete',
});

const css = readFileSync(join(__dirname, '..', 'src', 'styles', 'thread.css'), 'utf8')
  .replace(/\r\n/g, '\n')
  .replace(/\/\*[\s\S]*?\*\//g, '');
/** The declarations of every rule whose selector list includes this selector exactly, joined. */
function rule(selector: string): string {
  let out = '';
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    // `:not(.sf *)` keeps the prose rules out of a surface (VB1); it says nothing about how an answer is set.
    const sels = (m[1] ?? '').split(/,(?![^(]*\))/).map((x) => x.replace(/:not\(\.sf \*\)/g, '').trim());
    if (sels.includes(selector)) out += `${m[2] ?? ''}\n`;
  }
  if (!out) throw new Error(`No rule for ${selector} in thread.css`);
  return out;
}
/** The value the cascade ends on: the last declaration of the property among the matching rules. */
const decl = (selector: string, prop: string) =>
  [...rule(selector).matchAll(new RegExp(`(?:^|;|\\s)${prop}:\\s*([^;]+);`, 'g'))].at(-1)?.[1]?.trim();

beforeEach(() => {
  queryClient.clear();
  for (const f of Object.values(api)) (f as ReturnType<typeof vi.fn>).mockReset();
  (api.get as ReturnType<typeof vi.fn>).mockResolvedValue(null);
  useUi.setState({ demo: false });
});

describe('an answer set like a document', () => {
  it('reaches the page as headings, nested lists, a table, a quote and bold the stylesheet can address', async () => {
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <Tooltip.Provider>
          <Message m={view()} threadId="thr_1" selected={false} onSelect={() => undefined} />
        </Tooltip.Provider>
      </QueryClientProvider>,
    );
    const md = await waitFor(() => {
      const el = container.querySelector('.msg__body .md');
      expect(el?.querySelector('h1')).not.toBeNull();
      return el as HTMLElement;
    });
    for (const h of ['h1', 'h2', 'h3', 'h4']) expect(md.querySelector(h), h).not.toBeNull();
    expect(md.querySelector('ul ul > li')?.textContent).toContain('Capacity holds');
    expect(md.querySelector('ol')?.children).toHaveLength(2);
    expect(md.querySelector('[data-streamdown="table-wrapper"] > div > table th')?.textContent).toBe(
      'Supplier',
    );
    expect(md.querySelector('blockquote')?.textContent).toContain('warranty');
    expect(md.querySelector('hr')).not.toBeNull();
    // Bold is a span in Streamdown, not a strong element: the stylesheet must address it.
    expect(md.querySelector('[data-streamdown="strong"]')?.textContent).toBe('2 MWh');
    expect(md.querySelector('[data-streamdown="inline-code"]')?.textContent).toBe('sources.read');
    // The first child has no gap above, whatever it is.
    expect(md.firstElementChild?.tagName).toBe('H1');
  });

  it('gives each heading level its own size and weight, with more space above than below', () => {
    const sizes = ['h1', 'h2', 'h3'].map((h) => decl(`.md ${h}`, 'font-size'));
    expect(sizes).toEqual(['var(--md-h1)', 'var(--md-h2)', 'var(--md-h3)']);
    const scale = Object.fromEntries(
      [...rule('.md').matchAll(/--md-(h\d):\s*([^;]+);/g)].map((m) => [m[1], m[2]]),
    );
    const factor = (v: string) => Number(/\*\s*([\d.]+)\)/.exec(v)?.[1] ?? 1);
    expect(factor(scale.h1 ?? '')).toBeGreaterThan(factor(scale.h2 ?? ''));
    expect(factor(scale.h2 ?? '')).toBeGreaterThan(factor(scale.h3 ?? ''));
    expect(factor(scale.h3 ?? '')).toBeGreaterThan(factor(scale.h4 ?? ''));
    expect(scale.h1).toContain('var(--read-size)');
    const weights = ['h1', 'h2', 'h3', 'h4'].map((h) => Number(decl(`.md ${h}`, 'font-weight')));
    expect(weights.every((w) => w >= 600)).toBe(true);
    expect(weights[0]).toBeGreaterThan(weights[3] ?? 0);
    // Above more than below, and none above the first one.
    expect(Number.parseFloat(decl('.md h2', 'margin-top') ?? '0')).toBeGreaterThan(
      Number.parseFloat(rule('.md h1').match(/margin:\s*[\d.]+em 0 ([\d.]+)em/)?.[1] ?? '99'),
    );
    expect(decl('.md > :is(h1, h2, h3, h4, h5, h6):first-child', 'margin-top')).toBe('0');
  });

  it('sets bold in the strong ink, lists with real marks, and tables that scroll inside', () => {
    expect(decl(".md [data-streamdown='strong']", 'color')).toBe('var(--fg)');
    expect(Number(decl(".md [data-streamdown='strong']", 'font-weight'))).toBeGreaterThanOrEqual(600);
    expect(decl('.msg__body .md ul', 'list-style')).toBe('disc');
    expect(decl('.msg__body .md ul ul', 'list-style')).toBe('circle');
    expect(decl('.msg__body .md ol', 'list-style')).toBe('decimal');
    expect(decl('.msg__body .md ul > li::before', 'content')).toBe('none');
    expect(decl('.md > p + :is(ul, ol)', 'margin-top')).toBe('0.4em');
    expect(decl(".md [data-streamdown='table-wrapper'] > div", 'overflow-x')).toBe('auto');
    expect(decl('.md tbody tr:nth-child(even) > td', 'background')).toBe('var(--wash-2)');
    expect(decl('.md blockquote', 'border-left')).toContain('var(--hair-2)');
    // Inline code never drops below the 13px floor.
    expect(decl(".md [data-streamdown='inline-code']", 'font-size')).toContain('var(--t-small)');
  });
});
