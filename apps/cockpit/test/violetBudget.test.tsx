/**
 * TY1 (look and feel review, 30 Nov, fixes 3 and 4): a screen of buttons, tabs and chips at weight 650 left nothing
 * to lead, and solid violet sat on a telemetry request while Send was grey. Signal violet is for focus, the primary
 * action and live state; here it is held to that through the shared components and tokens:
 *
 *   - the button family is 500, the primary alone 600; the active pill tab and form labels are 500 too
 *   - a source mark (the numbered chip and the inline chip) is ink on the well, violet when reached
 *   - the "Recommended" word on a setup choice is ink
 *   - Share stats, the self-check, Browse files and Make the notebook are secondary buttons
 *   - Send is violet when it is armed, and grey when it is not
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return { ...real, api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), del: vi.fn() } };
});

import { api } from '../src/lib/api';
import { queryClient } from '../src/lib/query';
import { ShareStatsCard } from '../src/telemetry/ShareStats';

const read = (rel: string) => readFileSync(join(__dirname, rel), 'utf8');
const aperture = (f: string) => read(`../../../packages/aperture/src/${f}`);
const styles = (f: string) => read(`../src/styles/${f}`);

/** The body of the first rule whose selector list is exactly `sel`. */
function rule(css: string, sel: string): string {
  const esc = sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\n)${esc}\\s*\\{([^}]*)\\}`).exec(css)?.[1] ?? '';
}
const weight = (body: string) => Number(/font-weight:\s*(\d+)/.exec(body)?.[1]);

describe('type: nothing is bold by default', () => {
  const button = aperture('button.css');

  it('puts the button family at 500 and the primary alone at 600', () => {
    expect(weight(rule(button, '.ap-btn'))).toBe(500);
    expect(weight(rule(button, '.ap-btn--primary'))).toBe(600);
  });

  it('leaves no variant of the family above the primary', () => {
    for (const v of ['secondary', 'danger', 'quiet', 'bar'])
      expect(rule(button, `.ap-btn--${v}`), v).not.toMatch(/font-weight:\s*(6[5-9]\d|[7-9]\d\d)/);
  });

  it('draws the active pill tab and a form label at 500', () => {
    const tabs = aperture('tabs.css');
    const pill =
      /\.ap-tabs--pills \.ap-tab:is\(\[aria-selected='true'\], \[data-state='active'\]\)\s*\{([^}]*)\}/.exec(
        tabs,
      )?.[1];
    expect(weight(pill ?? '')).toBe(500);
    expect(weight(/\.field > span:first-child\s*\{([^}]*)\}/.exec(styles('base.css'))?.[1] ?? '')).toBe(500);
  });
});

describe('violet: a source mark and a recommendation are not actions', () => {
  it('draws the numbered source mark in ink on the well, and in violet when reached', () => {
    const css = styles('thread.css');
    const rest = rule(css, '.cite');
    expect(rest).toMatch(/color:\s*var\(--ink-2\)/);
    expect(rest).toMatch(/background:\s*var\(--well\)/);
    expect(rest).not.toMatch(/--signal/);
    expect(rule(css, '.cite:is(:hover, :focus-visible)')).toMatch(/--signal-ink/);
  });

  it('draws the inline citation chip the same way', () => {
    const css = styles('kit.css');
    const rest = rule(css, '.cite-chip[data-live]');
    expect(rest).toMatch(/color:\s*var\(--ink-2\)/);
    expect(rest).toMatch(/background:\s*var\(--well\)/);
    expect(rest).not.toMatch(/--signal/);
    expect(css).toMatch(/\.cite-chip\[data-live\]:is\(:hover, :focus-visible\),/);
  });

  it('draws "Recommended" in ink', () => {
    expect(rule(styles('pages.css'), '.option__rec')).not.toMatch(/--signal/);
  });
});

describe('violet: one solid per view, and Send earns it', () => {
  it('is violet when armed and a plain well when not', () => {
    const css = styles('thread.css');
    expect(rule(css, '.send')).toMatch(/background:\s*var\(--signal\)/);
    expect(rule(css, '.send:disabled')).toMatch(/background:\s*var\(--chalk-2\)/);
    expect(styles('composer.css')).toMatch(/\.send\[data-ready\]\s*\{[^}]*--signal-rgb/);
  });

  const quiet = (file: string) => read(`../src/${file}`);
  it('keeps the self-check, Browse files and Make the notebook off the primary plate', () => {
    expect(quiet('ops/HealthScreen.tsx')).not.toMatch(/buttonClass\(\{ variant: 'primary', size: 'sm' \}\)/);
    expect(quiet('ui/filepick/FilePicker.tsx')).not.toMatch(/buttonClass\(\{ variant: 'primary' \}\)/);
    expect(quiet('setup/MakeItYours.tsx')).not.toMatch(/variant="primary"/);
  });
});

describe('violet: the telemetry request is a secondary button', () => {
  beforeEach(() => {
    queryClient.clear();
    vi.mocked(api.get).mockResolvedValue({ consent: 'unset', events: 0 });
  });

  it('asks with a plain plate, so Home is not led by it', async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <Tooltip.Provider>
          <ShareStatsCard place="home" />
        </Tooltip.Provider>
      </QueryClientProvider>,
    );
    const ask = await screen.findByRole('button', { name: 'Share stats' });
    expect(ask.className).toContain('ap-btn--secondary');
    expect(ask.className).not.toContain('ap-btn--primary');
  });
});
