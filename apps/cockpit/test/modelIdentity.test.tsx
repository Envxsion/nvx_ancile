/**
 * MI1: each model has a mark (its family's colour and shape, its own initials). The thread shows a
 * seam where the answering model changes, with "Show only" and "Next answer by"; a filter hides the
 * other models' answers; two models of one family share a colour and differ in initials; a plan copy
 * and a key copy of one model share a mark and differ by the payer tag.
 */
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/models', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/models')>();
  return { ...real, chooseModel: vi.fn().mockResolvedValue(undefined) };
});

import { keys } from '../src/lib/data';
import { hueFor } from '../src/lib/mappers';
import { chooseModel } from '../src/lib/models';
import { queryClient } from '../src/lib/query';
import type { MessageView, ModelView } from '../src/lib/types';
import { displayName, sameModelBothWays, tierPayerWords } from '../src/models/billing';
import { FAMILY_HUES, familyHue, familyKey } from '../src/models/identity';
import { FAMILY_SHAPES, familyShape, identityOf, initialsOf } from '../src/models/mark';
import { ModelFilterBar, SeamActions } from '../src/thread/ModelSeam';
import { useModelFilter } from '../src/thread/modelFilter';
import { hiddenUnder, seamsOf } from '../src/thread/modelSeams';
import { ModelMark } from '../src/ui/ModelMark';

const model = (id: string, name: string, p: Partial<ModelView> = {}): ModelView => ({
  id,
  name,
  provider: 'Anthropic',
  hue: 'azure',
  family: 'anthropic',
  via: 'direct',
  contextWindow: 200_000,
  status: 'ready',
  ...p,
});

const msg = (id: string, role: 'user' | 'assistant', modelId: string | null = null): MessageView => ({
  id,
  parentId: null,
  role,
  blocks: [],
  modelId,
  createdAt: '2026-10-29T00:00:00Z',
});

const wrap = (ui: ReactNode) => (
  <QueryClientProvider client={queryClient}>
    <Tooltip.Provider>{ui}</Tooltip.Provider>
  </QueryClientProvider>
);

describe('a family has one colour and one shape', () => {
  it('folds the provider names for one family into one', () => {
    expect(familyKey('mistralai')).toBe('mistral');
    expect(familyKey('meta-llama')).toBe('meta');
    expect(familyKey('x-ai')).toBe('xai');
    expect(familyKey('moonshotai')).toBe('moonshot');
    expect(familyKey('z-ai')).toBe('zai');
    expect(familyHue('mistralai')).toBe(familyHue('mistral'));
    expect(familyShape('x-ai')).toBe(familyShape('xai'));
  });

  it('keeps the colours people already know', () => {
    expect(hueFor('anthropic')).toBe('azure');
    expect(hueFor('openai')).toBe('jade');
    expect(hueFor('google')).toBe('amber');
    expect(hueFor('qwen')).toBe('cyan');
    expect(hueFor('meta')).toBe('coral');
    expect(hueFor('mistral')).toBe('magenta');
    expect(hueFor('offline-echo')).toBe('chalk');
  });

  it('never gives two known families the same colour and the same shape', () => {
    const seen = new Map<string, string>();
    expect(Object.keys(FAMILY_SHAPES).sort()).toEqual(Object.keys(FAMILY_HUES).sort());
    for (const [family, hue] of Object.entries(FAMILY_HUES)) {
      const key = `${hue}/${FAMILY_SHAPES[family]}`;
      expect(seen.get(key), `${family} and ${seen.get(key)}`).toBeUndefined();
      seen.set(key, family);
    }
  });

  it('gives an unknown family the same mark every time', () => {
    expect(familyHue('brand-new-lab')).toBe(familyHue('brand-new-lab'));
    expect(familyShape('brand-new-lab')).toBe(familyShape('brand-new-lab'));
  });

  it('shares one colour and one shape across Sonnet and Opus, with different initials', () => {
    const sonnet = identityOf({ name: 'Claude Sonnet 4.5', family: 'anthropic' });
    const opus = identityOf({ name: 'Claude Opus 4.5', family: 'anthropic' });
    expect(sonnet.hue).toBe(opus.hue);
    expect(sonnet.shape).toBe(opus.shape);
    expect(sonnet.initials).toBe('CS');
    expect(opus.initials).toBe('CO');
  });

  it('lets a chosen colour replace the family colour and keeps the shape', () => {
    const chosen = identityOf({ name: 'Claude Opus', family: 'anthropic', chosenHue: 'coral' });
    expect(chosen.hue).toBe('coral');
    expect(chosen.shape).toBe(familyShape('anthropic'));
  });

  it('takes initials without version numbers', () => {
    expect(initialsOf('Gemini 3.5 Flash Lite')).toBe('GF');
    expect(initialsOf('GPT-5 mini')).toBe('GM');
    expect(initialsOf('Qwen')).toBe('Q');
    expect(initialsOf('')).toBe('?');
  });
});

describe('the mark', () => {
  it('draws the family shape with the initials, and names the model for a screen reader when alone', () => {
    const { container } = render(<ModelMark name="Claude Opus" family="anthropic" hue="azure" />);
    const svg = container.querySelector('svg.mmark');
    expect(svg?.getAttribute('data-shape')).toBe(familyShape('anthropic'));
    expect(svg?.getAttribute('role')).toBe('img');
    expect(svg?.getAttribute('aria-label')).toBe('Claude Opus');
    expect(container.querySelector('.mmark__initials')?.textContent).toBe('CO');
    expect(container.querySelector('title')?.textContent).toBe('Claude Opus');
  });

  it('hides itself from a screen reader when the name is written beside it', () => {
    const { container } = render(<ModelMark name="Claude Opus" family="anthropic" hue="azure" decorative />);
    expect(container.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    // The name still shows on hover (the SVG title), but a screen reader does not read it twice.
    expect(container.querySelector('title')?.textContent).toBe('Claude Opus');
  });

  it('uses a colour from the identity tokens, never a literal colour', () => {
    const { container } = render(<ModelMark name="X" family="openai" hue="jade" />);
    expect((container.querySelector('svg') as SVGElement).style.getPropertyValue('--hue')).toBe(
      'var(--s-jade)',
    );
  });
});

describe('who pays is a tag, not a new mark', () => {
  const plan = model('claude-code/sonnet', 'Sonnet', { billing: { kind: 'plan', payer: 'max' } });
  const key = model('anthropic/sonnet', 'Sonnet', { billing: { kind: 'key', payer: 'anthropic' } });

  it('names the two copies apart and gives them one mark', () => {
    const dupes = sameModelBothWays([plan, key]);
    expect(displayName(plan, dupes)).toBe('Sonnet · Max plan');
    expect(displayName(key, dupes)).toBe('Sonnet · API key');
    expect(identityOf(plan)).toEqual(identityOf(key));
  });

  it('puts tier and payer in the hover words of the footer', () => {
    expect(tierPayerWords({ tier: 'balanced', billing: { kind: 'plan', payer: 'max' } })).toBe(
      'Balanced tier · Your Claude Max plan',
    );
    expect(tierPayerWords({})).toBeNull();
  });
});

describe('seams and the filter', () => {
  const thread = [
    msg('u1', 'user'),
    msg('a1', 'assistant', 'm/sonnet'),
    msg('u2', 'user'),
    msg('a2', 'assistant', 'm/opus'),
    msg('u3', 'user'),
    msg('a3', 'assistant', 'm/opus'),
    msg('u4', 'user'),
    msg('a4', 'assistant', 'm/sonnet'),
  ];

  it('draws a seam only where the answering model changes, never before the first answer', () => {
    const seams = seamsOf(thread, new Set());
    expect([...seams.keys()]).toEqual(['a2', 'a4']);
    expect(seams.get('a2')).toEqual({ from: 'm/sonnet', to: 'm/opus' });
  });

  it('names the model that really answered when a fallback wrote the answer', () => {
    const fell = {
      ...msg('a2', 'assistant', 'm/haiku'),
      fallback: { from: 'm/opus', reason: 'rate_limited' },
    };
    const seams = seamsOf(
      [msg('u1', 'user'), msg('a1', 'assistant', 'm/opus'), msg('u2', 'user'), fell],
      new Set(),
    );
    expect(seams.get('a2')?.to).toBe('m/haiku');
  });

  it('hides the other models answers and the questions only they answered', () => {
    const hidden = hiddenUnder(thread, 'm/opus');
    expect([...hidden].sort()).toEqual(['a1', 'a4', 'u1', 'u4']);
    expect(hiddenUnder(thread, null).size).toBe(0);
  });

  it('keeps a question that has no answer yet', () => {
    const pending = [...thread, msg('u5', 'user')];
    expect(hiddenUnder(pending, 'm/opus').has('u5')).toBe(false);
  });

  it('draws no seam between answers that a filter left on screen', () => {
    const hidden = hiddenUnder(thread, 'm/opus');
    expect(seamsOf(thread, hidden).size).toBe(0);
  });
});

describe('the seam line', () => {
  const opus = model('anthropic/opus', 'Opus');

  beforeEach(() => {
    queryClient.setQueryData(keys.models, [opus]);
    useModelFilter.setState({ byThread: {} });
    vi.mocked(chooseModel).mockClear();
  });
  afterEach(() => queryClient.clear());

  it('offers "Show only" and "Next answer by" for the model that answered', () => {
    render(wrap(<SeamActions threadId="thr_1" modelId={opus.id} />));
    expect(screen.getByText(/The answering model changed to/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Next answer by Opus' }));
    // The same choice the model picker makes, for this thread.
    expect(chooseModel).toHaveBeenCalledWith(opus, 'thr_1');
    fireEvent.click(screen.getByRole('button', { name: 'Show only Opus' }));
    expect(useModelFilter.getState().byThread.thr_1).toBe(opus.id);
  });

  it('says it is filtering and gives the way back', () => {
    useModelFilter.getState().only('thr_1', opus.id);
    render(
      wrap(
        <ol>
          <ModelFilterBar threadId="thr_1" modelId={opus.id} />
        </ol>,
      ),
    );
    expect(screen.getByRole('status').textContent).toContain('Showing only answers by Opus');
    fireEvent.click(screen.getByRole('button', { name: 'Show all answers' }));
    expect(useModelFilter.getState().byThread.thr_1).toBeUndefined();
  });
});
