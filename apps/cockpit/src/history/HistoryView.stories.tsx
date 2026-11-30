/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: History
 *  Ref      |  HI1 section 7 · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The one History view and the one storage control in the
 *           |  states the spec lists, at every width, in both worlds,
 *           |  with the long strings the hard data brings.
 *  How      |  Core is answered by declared calls. Restore, Repair and
 *           |  Delete are not played: they change data, and their
 *           |  tests are in test/historyView.test.tsx.
 * ------------------------------------------------------------------
 */

import {
  GIB,
  type HistoryEntry,
  type HistoryList,
  type HistoryStorageReport,
  historyLink,
} from '@nvx/contracts';
import { coreDown, quietCore } from '../../testbed/gallery/core';
import { defineStories, na, never } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { HistoryStorage } from '../routes/settings/HistoryStorage';
import { HistoryView } from './HistoryView';

const HOUR = 3_600_000;
const PATH = 'preferences.md';

function entries(c: StoryCtx, n: number): HistoryEntry[] {
  return c.list(n, (i) => ({
    kind: 'memory' as const,
    object_id: PATH,
    version_id: `v${i + 1}`,
    at: c.ago((i + 1) * 5 * HOUR),
    author:
      i % 3 === 0
        ? {
            kind: 'agent' as const,
            name: c.hard ? c.str.slug : 'memory',
            run: 'run_7',
            model: c.hard ? c.str.model : 'haiku',
          }
        : i % 3 === 1
          ? { kind: 'you' as const }
          : { kind: 'unknown' as const },
    summary: c.hard ? c.str.sentence : `Prefer British spelling, change ${i + 1}`,
    size_bytes: 2048 * (i + 1),
    marks: i === 0 ? ['current' as const] : [],
    content: 'ok' as const,
    restorable: i !== 0,
    restorable_reason: i === 0 ? 'This is the version in use now.' : null,
    delete_refused: 'This kind keeps its whole history and does not delete single versions.',
    actions:
      i === 0
        ? ['copy' as const, 'keep' as const]
        : ['restore' as const, 'compare' as const, 'keep' as const, 'copy' as const],
    link: historyLink('memory', PATH, `v${i + 1}`),
  }));
}

const list = (items: HistoryEntry[], over: Partial<HistoryList> = {}): HistoryList => ({
  kind: 'memory',
  object_id: PATH,
  items,
  planned: null,
  unavailable: false,
  ...over,
});

const diff = (c: StoryCtx) => ({
  form: 'words',
  words: [
    { op: 'eq', text: 'Use ' },
    { op: 'del', text: c.hard ? c.str.unbroken : 'American' },
    { op: 'ins', text: 'British' },
    { op: 'eq', text: ' spelling in every answer.' },
  ],
  note: null,
  missing: false,
});

function view(c: StoryCtx, items: HistoryEntry[], over: Partial<HistoryList> = {}, extra?: () => void) {
  quietCore(c);
  c.api('GET', `/history/memory/${encodeURIComponent(PATH)}`, list(items, over));
  c.api('GET', `/history/memory/${encodeURIComponent(PATH)}/*/diff`, diff(c));
  extra?.();
  return (
    <div style={{ padding: 8, maxWidth: 560 }}>
      <HistoryView kind="memory" objectId={PATH} />
    </div>
  );
}

const sources = (c: StoryCtx, over: (e: HistoryEntry) => HistoryEntry): HistoryEntry[] =>
  entries(c, 3).map((e, i) => (i === 1 ? over(e) : e));

const report = (over: Partial<HistoryStorageReport> = {}): HistoryStorageReport => ({
  limits: { keep_gb: 10, per_kind: {} },
  used_bytes: 4 * GIB,
  limit_bytes: 10 * GIB,
  parts: [
    { kind: 'deleted', label: 'Recently deleted', bytes: GIB, count: 12, planned: null },
    { kind: 'source', label: 'Earlier source versions', bytes: 2 * GIB, count: 90, planned: null },
    { kind: 'memory', label: 'Memory history', bytes: 600 * 1024 ** 2, count: null, planned: null },
    { kind: 'settings', label: 'Settings changes', bytes: 40 * 1024 ** 2, count: null, planned: null },
    { kind: 'flow', label: 'Flow versions', bytes: 12 * 1024 ** 2, count: 31, planned: null },
    { kind: 'note', label: 'Note history', bytes: 0, count: null, planned: 'NK1' },
  ],
  always_kept_bytes: GIB,
  state: 'under',
  forecast_weeks: null,
  disk_full: false,
  knowledge: 'ok',
  always_kept: 'Always kept: anything cited, anything you keep forever, and the last 30 days.',
  ...over,
});

const plan = (count: number) => ({
  parts: [
    { kind: 'source', count, bytes: 2.1 * GIB },
    { kind: 'deleted', count: 0, bytes: 0 },
  ],
  count,
  bytes: 2.1 * GIB,
  summary: `Would remove ${count} earlier versions, oldest first (2.1 GB). None is cited or kept.`,
  resuming: false,
  unknown: [],
});

function storage(c: StoryCtx, r: HistoryStorageReport, tidy?: unknown) {
  quietCore(c);
  c.api('GET', '/history/storage', r);
  c.api('GET', '/history/tidy', tidy ?? plan(0));
  c.api('PUT', '/history/limits', { limits: r.limits });
  return (
    <div style={{ padding: 8, maxWidth: 560 }}>
      <HistoryStorage />
    </div>
  );
}

function deleted(c: StoryCtx, withItems: boolean) {
  quietCore(c);
  const kinds = ['notebook', 'thread', 'source', 'note'] as const;
  c.api('GET', '/trash', {
    items: withItems
      ? c.list(c.hard ? 12 : 5, (i) => ({
          kind: kinds[i % kinds.length],
          id: `del_${i}`,
          title: c.hard ? c.str.title : `Pump curves ${i + 1}`,
          notebook: i % 2 ? { id: 'nbk_1', title: c.hard ? c.str.title : 'Pumps', deleted: false } : null,
          private: i === 1,
          deleted_at: c.ago((i + 1) * 20 * HOUR),
          purge_at: c.ago(-(30 - i) * 24 * HOUR),
          contents: i % kinds.length === 0 ? { threads: 6, notes: 3, sources: 4 } : null,
          caution: null,
          legacy: false,
          bytes: 1024 * (i + 1),
        }))
      : [],
    retention_days: 30,
    limit_gb: null,
    unavailable: [],
  });
  c.api('GET', '/history/deleted/all', list([], { kind: 'deleted', object_id: 'all' }));
  return (
    <div style={{ padding: 8, maxWidth: 560 }}>
      <HistoryView kind="deleted" objectId="all" />
    </div>
  );
}

export default defineStories({
  id: 'history.view',
  title: 'History',
  minTile: [280, 780],
  maturity: 'draft',
  meta: { layer: 2, intent: 'read', attention: 'low' },
  states: {
    loading: (c) => {
      quietCore(c);
      c.api('GET', `/history/memory/${encodeURIComponent(PATH)}`, never);
      return (
        <div style={{ padding: 8, maxWidth: 560 }}>
          <HistoryView kind="memory" objectId={PATH} />
        </div>
      );
    },
    empty: (c) => view(c, []),
    error: (c) => {
      quietCore(c);
      c.api('GET', `/history/memory/${encodeURIComponent(PATH)}`, coreDown);
      return (
        <div style={{ padding: 8, maxWidth: 560 }}>
          <HistoryView kind="memory" objectId={PATH} />
        </div>
      );
    },
    partial: (c) => view(c, entries(c, 3), { unavailable: true }),
    cancelled: na(
      'Closing the delete question changes nothing; it is covered by the cited and delete states.',
    ),
    offline: na(
      'With Core away the last list stays and says so; the unit test holds that, the gallery cannot hold a list and fail it.',
    ),
    private: na(
      'Summarise what changed (private notebooks, a local model) waits on NK1 and NB2-branches; nothing in this view reads a notebook.',
    ),
    noKey: na('Reading history uses no provider key.'),
    overBudget: na('Reading and restoring history spend nothing.'),
    modelUnavailable: na('History calls no model until Summarise what changed is built.'),

    oneVersion: (c) => view(c, entries(c, 1)),
    many: (c) => view(c, entries(c, c.hard ? 12 : 6)),
    selected: {
      render: (c) => view(c, entries(c, 4)),
      play: [{ do: 'click', target: '.history__entry:nth-child(2) .history__head' }],
    },
    cited: {
      render: (c) =>
        view(
          c,
          sources(c, (e) => ({
            ...e,
            marks: ['cited'],
            delete_refused: 'An answer cites this version, so it stays until those answers are deleted.',
          })),
        ),
      play: [{ do: 'click', target: '.history__entry:nth-child(2) .history__head' }],
    },
    kept: (c) =>
      view(
        c,
        sources(c, (e) => ({ ...e, marks: ['kept'] })),
      ),
    missing: {
      render: (c) =>
        view(
          c,
          sources(c, (e) => ({
            ...e,
            content: 'missing',
            restorable: false,
            restorable_reason: "This version's content is missing.",
            actions: ['keep', 'copy'],
          })),
        ),
      play: [{ do: 'click', target: '.history__entry:nth-child(2) .history__head' }],
    },
    compact: (c) => {
      quietCore(c);
      c.api('GET', `/history/memory/${encodeURIComponent(PATH)}`, list(entries(c, 8)));
      return (
        <div style={{ padding: 8, maxWidth: 360 }}>
          <HistoryView kind="memory" objectId={PATH} compact onOpenAll={() => undefined} />
        </div>
      );
    },
    planned: (c) => {
      quietCore(c);
      c.api('GET', '/history/note/n1', list([], { kind: 'note', object_id: 'n1', planned: 'NK1' }));
      return (
        <div style={{ padding: 8, maxWidth: 560 }}>
          <HistoryView kind="note" objectId="n1" />
        </div>
      );
    },
    deletedItems: (c) => deleted(c, true),
    deletedEmpty: (c) => deleted(c, false),
    storageUnder: (c) => storage(c, report()),
    storageNear: (c) =>
      storage(c, report({ state: 'near', used_bytes: 9 * GIB, forecast_weeks: 3 }), plan(40)),
    storageOver: {
      render: (c) => storage(c, report({ state: 'over', used_bytes: 12 * GIB }), plan(214)),
      play: [{ do: 'click', target: 'button[aria-pressed]' }],
    },
    storageDiskFull: (c) => storage(c, report({ disk_full: true })),
  },
});
