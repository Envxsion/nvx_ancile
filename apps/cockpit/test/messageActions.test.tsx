/**
 * A message's actions: three on the bar and the rest in More (25 Nov). Thirteen icons in a row, seven to nine of
 * them for any one message, was the loudest thing on the page and most were never pressed. The three are what the
 * role does most; nothing was removed, so every action must still be reachable, with its words and its key.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as Tooltip from '@radix-ui/react-tooltip';
import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/api', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/lib/api')>();
  return {
    ...real,
    api: {
      get: vi.fn().mockResolvedValue([]),
      post: vi.fn().mockResolvedValue({}),
      put: vi.fn().mockResolvedValue({}),
      patch: vi.fn().mockResolvedValue({}),
      del: vi.fn().mockResolvedValue({}),
    },
  };
});

import { hasBinding } from '../src/keys/dispatch';
import { bindingById } from '../src/keys/registry';
import { queryClient } from '../src/lib/query';
import type { MessageView } from '../src/lib/types';
import { useUi } from '../src/state/ui';
import { MESSAGE_ACTIONS, MessageActions } from '../src/thread/MessageActions';
import { moreEntries, PRIMARY, primaryOf } from '../src/thread/messageMore';

const read = (rel: string) => readFileSync(join(import.meta.dirname, '..', 'src', rel), 'utf8');

const wrap = (ui: ReactNode) =>
  render(
    <QueryClientProvider client={queryClient}>
      <Tooltip.Provider>{ui}</Tooltip.Provider>
    </QueryClientProvider>,
  );

const msg = (p: Partial<MessageView> & Pick<MessageView, 'id' | 'role'>): MessageView => ({
  parentId: null,
  blocks: [],
  parts: [{ type: 'text', text: `${p.id} text` }],
  modelId: null,
  createdAt: '2026-10-14T10:00:00Z',
  status: 'complete',
  ...p,
});
const you = msg({ id: 'm1', role: 'user' });
const answer = msg({ id: 'm2', role: 'assistant', parentId: 'm1' });

beforeEach(() => {
  queryClient.clear();
  useUi.setState({ demo: false });
});

const barNames = () =>
  within(screen.getByRole('toolbar', { name: 'Message actions' }))
    .getAllByRole('button')
    .map((b) => b.getAttribute('aria-label'));

describe('the bar shows three actions and More', () => {
  it('your own message: edit, copy, branch', () => {
    wrap(<MessageActions message={you} threadId="thr_1" visible />);
    expect(barNames()).toEqual(['Edit', 'Copy', 'Branch from here', 'More actions']);
  });

  it('an answer: copy, regenerate, branch', () => {
    wrap(<MessageActions message={answer} threadId="thr_1" visible />);
    expect(barNames()).toEqual(['Copy', 'Regenerate', 'Branch from here', 'More actions']);
  });

  it('keeps the tour target on Branch, which is on the bar for both', () => {
    const { container } = wrap(<MessageActions message={answer} threadId="thr_1" visible />);
    expect(container.querySelector('[data-tour="branch-here"]')).toHaveAttribute(
      'aria-label',
      'Branch from here',
    );
  });

  it('has no second "more" beside Copy: the forms of copy are in More', () => {
    wrap(<MessageActions message={answer} threadId="thr_1" visible />);
    expect(screen.queryByRole('button', { name: /More ways to copy/ })).toBeNull();
  });
});

describe('everything else is one press away, with the same words and keys', () => {
  const labels = (entries: ReturnType<typeof moreEntries>): string[] =>
    entries.flatMap((e) => ('label' in e ? [e.label, ...('items' in e ? labels(e.items) : [])] : []));

  it('the bar and the menu together hold every action of the role, none twice', () => {
    for (const role of ['user', 'assistant'] as const) {
      const actions = MESSAGE_ACTIONS.filter((a) => a.roles.includes(role));
      const bar = primaryOf(role, actions).map((a) => a.label);
      const menu = labels(
        moreEntries({
          role,
          actions,
          run: () => undefined,
          bookmarked: false,
          models: [],
          copy: [],
          developer: [],
        }),
      );
      for (const a of actions) {
        const where = [...bar, ...menu].filter((l) => l === a.label).length;
        expect(where, `${role}: ${a.label}`).toBe(1);
      }
    }
  });

  it('each row carries its key from the keymap, and Delete is last and marked as danger', () => {
    const actions = MESSAGE_ACTIONS.filter((a) => a.roles.includes('assistant'));
    const rows = moreEntries({
      role: 'assistant',
      actions,
      run: () => undefined,
      bookmarked: false,
      models: [],
      copy: [],
      developer: [],
    });
    const factcheck = rows.find((r) => 'label' in r && r.label === 'Fact-check');
    expect(factcheck).toMatchObject({ keys: bindingById('message.factcheck')?.keys });
    const last = rows.at(-1);
    expect(last).toMatchObject({ label: 'Delete from here', danger: true });
  });

  it('names a bookmarked answer’s row as taking the bookmark off', () => {
    const actions = MESSAGE_ACTIONS.filter((a) => a.roles.includes('assistant'));
    const rows = moreEntries({
      role: 'assistant',
      actions,
      run: () => undefined,
      bookmarked: true,
      models: [],
      copy: [],
      developer: [],
    });
    expect(rows.some((r) => 'label' in r && r.label === 'Remove the bookmark')).toBe(true);
    expect(rows.some((r) => 'label' in r && r.label === 'Bookmark this answer')).toBe(false);
  });

  it('the menu on screen lists them, the ways to copy among them, and nothing the bar has', async () => {
    wrap(<MessageActions message={answer} threadId="thr_1" visible />);
    fireEvent.keyDown(screen.getByRole('button', { name: 'More actions' }), { key: 'Enter' });
    for (const name of [
      /Fact-check/,
      /Show sources/,
      /Open the receipt for this answer/,
      /Beam this question/,
      /Save as note/,
      /Bookmark this answer/,
      /Regenerate with another model/,
      /Copy as/,
      /Export this thread/,
      /Delete from here/,
    ])
      expect(await screen.findByRole('menuitem', { name })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /^Branch from here/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /^Copy$/ })).toBeNull();
  });

  it('every key still works with the menu closed', () => {
    wrap(<MessageActions message={answer} threadId="thr_1" visible armed />);
    for (const a of MESSAGE_ACTIONS.filter(
      (x) => x.roles.includes('assistant') && x.binding !== 'model.switch',
    ))
      expect(hasBinding(a.binding), a.binding).toBe(true);
  });

  it('only three per role are on the bar', () => {
    for (const ids of Object.values(PRIMARY)) expect(ids).toHaveLength(3);
  });
});

describe('the bar is for the keyboard and for touch too', () => {
  const thread = read('styles/thread.css');
  it('shows on keyboard focus anywhere in the message, not on hover alone', () => {
    expect(thread).toMatch(/\.msg__actions:focus-within/);
    expect(thread).toMatch(/\.msg:focus-within \.msg__actions/);
  });
  it('shows on the selected message where there is no hover', () => {
    expect(thread).toMatch(/@media \(hover: none\) \{\s*\.msg__actions\[data-visible\] \{\s*opacity: 1/);
  });
});
