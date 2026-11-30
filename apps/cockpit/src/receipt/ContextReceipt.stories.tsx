/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: what went into this answer
 *  Ref      |  M11 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state of the context receipt's opened section:
 *           |  the four modes, a note the Saver listed as one line, a
 *           |  thread where memory is switched off, a private
 *           |  notebook, many items left out (the list is cut and
 *           |  opens), nothing at all, and long titles.
 *  How      |  ContextReceiptView is drawn from fixtures checked
 *           |  against the contract; the notes' words are answered
 *           |  from a mocked memory file, as they are read in life.
 * ------------------------------------------------------------------
 */

import { type ContextItem, ContextReceipt } from '@nvx/contracts';
import { defineStories, fixture, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { ContextReceiptView } from './ContextReceipt';

const item = (id: string, over: Partial<ContextItem> = {}): ContextItem => ({
  id,
  section: 'facts',
  part: 'memory',
  source: 'PROJECTS/pumps.md',
  page: null,
  marker: null,
  score: null,
  state: 'confirmed',
  tokens: 24,
  included: true,
  reason: null,
  form: 'full',
  ...over,
});

const passage = (n: number, title: string, over: Partial<ContextItem> = {}): ContextItem =>
  item(`chk_${n}`, {
    section: 'evidence',
    part: 'evidence',
    source: title,
    page: n,
    marker: n,
    score: 0.9 - n * 0.07,
    tokens: 380,
    ...over,
  });

const NOTES: Record<string, string> = {
  'h:a1': 'Always quote pump flow in litres a minute.',
  'h:a2': 'The commissioning date is the 14th.',
  'h:b1': 'Lead with the answer, then the reasoning that matters.',
  'h:b2': 'Ask before doing anything that cannot be undone.',
  'h:c1': 'The P-300 seal wore faster at the dusty site.',
  'h:c2': 'Site 12 moved to a service interval of 400 hours.',
};

/** What the Memory screen's file read answers, so a note is shown in its words. */
function mockNotes(c: StoryCtx) {
  for (const path of ['AGENTS.md', 'USER.md', 'PROJECTS/pumps.md'])
    c.api('GET', `/memory/files/${path.split('/').map(encodeURIComponent).join('/')}`, {
      path,
      content: '',
      version: 'abc1234',
      entries: Object.entries(NOTES).map(([key, text]) => ({ key, text })),
    });
}

function base(over: Record<string, unknown> = {}) {
  return fixture(ContextReceipt, {
    message_id: 'msg_1',
    thread_id: 'thr_1',
    trace_id: 'a1b2c3',
    mode: 'balanced',
    mode_reason: 'default',
    window: 200_000,
    room: 8_000,
    sections: [
      { section: 'rules', budget: 1_200, used: 58, included: 2, left_out: 0 },
      { section: 'facts', budget: 2_000, used: 72, included: 3, left_out: 1 },
      { section: 'recent', budget: 800, used: 0, included: 0, left_out: 0 },
      { section: 'evidence', budget: 4_000, used: 1_140, included: 3, left_out: 1 },
    ],
    items: [
      item('AGENTS.md#h:b1', { section: 'rules', source: 'AGENTS.md', tokens: 28 }),
      item('AGENTS.md#h:b2', { section: 'rules', source: 'AGENTS.md', tokens: 30 }),
      item('PROJECTS/pumps.md#h:a1', { score: null }),
      item('PROJECTS/pumps.md#h:a2'),
      item('PROJECTS/pumps.md#h:c1', { state: 'suggested', score: 0.62 }),
      passage(1, 'P-300 datasheet'),
      passage(2, 'Service manual'),
      passage(3, 'Site visit notes'),
      item('PROJECTS/pumps.md#h:c2', { included: false, reason: 'budget', score: 0.4 }),
      passage(4, 'Site visit notes', { included: false, reason: 'budget', marker: null }),
    ],
    counts: { included: 8, left_out: 2, by_reason: { budget: 2 } },
    not_listed: 0,
    created_at: '2026-11-22T00:00:00.000Z',
    updated_at: '2026-11-22T00:00:00.000Z',
    ...over,
  });
}

// The tile scrolls on purpose: the Why panel that holds this section scrolls, so a long receipt is read by scrolling.
const show = (c: StoryCtx, r: ContextReceipt) => {
  mockNotes(c);
  return (
    <div
      style={{
        padding: 12,
        minWidth: 0,
        height: '100%',
        boxSizing: 'border-box',
        overflow: 'auto',
        overscrollBehavior: 'contain',
        scrollPadding: 8,
      }}
    >
      <ContextReceiptView receipt={r} />
    </div>
  );
};

export default defineStories({
  id: 'receipt.context',
  title: 'What went into this answer',
  minTile: [260, 120],
  maturity: 'draft',
  meta: { layer: 2, intent: 'inspect', attention: 'low' },
  states: {
    loading: na('The section is drawn only once Core has answered; until then nothing is shown.'),
    empty: (c) =>
      show(
        c,
        base({
          sections: [
            { section: 'rules', budget: 1_200, used: 0, included: 0, left_out: 0 },
            { section: 'facts', budget: 2_000, used: 0, included: 0, left_out: 0 },
            { section: 'recent', budget: 800, used: 0, included: 0, left_out: 0 },
            { section: 'evidence', budget: 4_000, used: 0, included: 0, left_out: 0 },
          ],
          items: [],
          counts: { included: 0, left_out: 0, by_reason: {} },
        }),
      ),
    error: na('An answer with no receipt, or one that cannot be read, shows no section at all.'),
    partial: (c) => show(c, base()),
    cancelled: na('A receipt is written as the turn goes; a stopped turn keeps what it had read.'),
    offline: na('Offline, Core is not reached and the section is not drawn.'),
    private: (c) =>
      show(
        c,
        base({
          sections: [
            { section: 'rules', budget: 0, used: 0, included: 0, left_out: 0 },
            { section: 'facts', budget: 0, used: 0, included: 0, left_out: 1 },
            { section: 'recent', budget: 0, used: 0, included: 0, left_out: 0 },
            { section: 'evidence', budget: 4_000, used: 760, included: 2, left_out: 0 },
          ],
          items: [
            item('memory', { reason: 'private', included: false, source: 'Memory', tokens: 0 }),
            passage(1, 'P-300 datasheet'),
            passage(2, 'Service manual'),
          ],
          counts: { included: 2, left_out: 1, by_reason: { private: 1 } },
        }),
      ),
    noKey: na('Reading what went into an answer needs no key.'),
    overBudget: (c) =>
      show(
        c,
        base({
          sections: [
            { section: 'rules', budget: 1_200, used: 58, included: 2, left_out: 0 },
            { section: 'facts', budget: 2_000, used: 1_980, included: 3, left_out: 20 },
            { section: 'recent', budget: 800, used: 0, included: 0, left_out: 0 },
            { section: 'evidence', budget: 4_000, used: 3_800, included: 9, left_out: 3 },
          ],
          items: [
            item('AGENTS.md#h:b1', { section: 'rules', source: 'AGENTS.md' }),
            item('AGENTS.md#h:b2', { section: 'rules', source: 'AGENTS.md' }),
            ...c.list({ normal: 8, hard: 14 }, (i) =>
              item(`PROJECTS/pumps.md#h:f${i}`, {
                included: i < 3,
                reason: i < 3 ? null : 'budget',
                score: 0.8 - i * 0.04,
              }),
            ),
            ...c.list({ normal: 4, hard: 9 }, (i) =>
              passage(i + 1, `Source ${i + 1}`, { included: i < 3, reason: i < 3 ? null : 'budget' }),
            ),
          ],
          counts: { included: 8, left_out: 23, by_reason: { budget: 23 } },
          not_listed: 9,
        }),
      ),
    modelUnavailable: na('The receipt is a record of a turn already answered; it needs no model.'),

    minimal: (c) =>
      show(
        c,
        base({
          mode: 'minimal',
          mode_reason: 'small_window',
          window: 8_000,
          room: 960,
          items: [passage(1, 'P-300 datasheet', { tokens: 460 })],
          counts: { included: 1, left_out: 0, by_reason: {} },
          sections: [
            { section: 'rules', budget: 336, used: 0, included: 0, left_out: 0 },
            { section: 'facts', budget: 240, used: 0, included: 0, left_out: 0 },
            { section: 'recent', budget: 96, used: 0, included: 0, left_out: 0 },
            { section: 'evidence', budget: 288, used: 460, included: 1, left_out: 0 },
          ],
        }),
      ),
    deep: (c) => show(c, base({ mode: 'deep', mode_reason: 'deep_job', room: 40_000 })),
    handoff: (c) =>
      show(
        c,
        base({
          mode: 'handoff',
          mode_reason: 'handoff',
          items: [
            item('task_state', { section: 'recent', part: 'task', source: 'Task state', tokens: 640 }),
            passage(1, 'P-300 datasheet'),
          ],
          counts: { included: 2, left_out: 0, by_reason: {} },
        }),
      ),
    listedAsLines: (c) =>
      show(
        c,
        base({
          items: [
            item('USER.md#h:a1', { section: 'rules', source: 'USER.md', form: 'line', tokens: 14 }),
            item('USER.md#h:a2', { section: 'rules', source: 'USER.md', form: 'line', tokens: 12 }),
            item('USER.md#h:c1', {
              section: 'rules',
              source: 'USER.md',
              included: false,
              reason: 'budget',
              tokens: 14,
            }),
          ],
          counts: { included: 2, left_out: 1, by_reason: { budget: 1 } },
        }),
      ),
    longTitles: (c) =>
      show(
        c,
        base({
          items: [
            passage(1, `${c.str.title} ${c.str.title} ${c.str.title}`.slice(0, 190)),
            passage(2, c.str.slug.repeat(6).slice(0, 190)),
            passage(3, 'Notes', { included: false, reason: 'low_score', score: 0.01 }),
          ],
          counts: { included: 2, left_out: 1, by_reason: { low_score: 1 } },
        }),
      ),
  },
});
