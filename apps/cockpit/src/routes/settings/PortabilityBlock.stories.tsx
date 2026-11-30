/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Settings, Export and import
 *  Ref      |  EX1 · UR3 (contracts/portability.ts) · LI1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The Export and import rows in every state: nothing
 *           |  exported yet, exporting, exported (with what was left
 *           |  out), stopped, failed (full disk), private notebooks
 *           |  included, an export checked and ready, importing,
 *           |  imported (with what was skipped), and refused (a newer
 *           |  format).
 *  How      |  PortabilityView is drawn with fixed data inside a
 *           |  settings column, so the check measures it at three
 *           |  widths in both worlds. Nothing here calls Core.
 * ------------------------------------------------------------------
 */

import { EMPTY_COUNTS, type ExportCounts, PortabilityJob } from '@nvx/contracts/portability';
import { defineStories, fixture, na } from '../../../testbed/gallery/define';
import type { StoryCtx } from '../../../testbed/gallery/types';
import { portabilitySettings } from '../../contracts/portability';
import { PortabilityView, type PortabilityViewProps } from './PortabilityBlock';

const NOW = new Date('2026-11-14T02:30:00Z');
const FOLDER = 'C:\\Users\\Ana\\AppData\\Local\\NVX Ancile\\exports\\ancile-export-2026-11-14-a1b2c3';
const iso = (minsAgo: number) => new Date(NOW.getTime() - minsAgo * 60_000).toISOString();

const counts = (over: Partial<ExportCounts> = {}): ExportCounts => ({
  ...EMPTY_COUNTS,
  notebooks: 4,
  threads: 212,
  messages: 5_400,
  notes: 31,
  sources: 58,
  images: 12,
  memory_files: 5,
  flows: 2,
  ...over,
});

const job = (over: Record<string, unknown>) =>
  fixture(PortabilityJob, {
    id: 'pjob_1',
    kind: 'export',
    status: 'done',
    phase: 'Done',
    done: 212,
    total: 212,
    path: FOLDER,
    counts: counts(),
    already_here: 0,
    left_out: [
      {
        what: '1 private notebook',
        why: 'Private notebooks are left out unless you choose to include them.',
      },
      { what: 'Keys, tokens and passwords', why: 'Secrets never leave the place they are kept.' },
      { what: 'Run logs and traces', why: 'They describe one computer, not your work.' },
    ],
    skipped: [],
    error: null,
    started_at: iso(3),
    finished_at: iso(2),
    ...over,
  });

const exportsOnDisk = [
  {
    name: 'ancile-export-2026-11-14-a1b2c3',
    path: FOLDER,
    created_at: iso(120),
    scope: { kind: 'workspace' as const },
    counts: counts(),
  },
];

const base: PortabilityViewProps = {
  notebooks: [
    { id: 'nb_1', title: 'Design notes' },
    { id: 'nb_2', title: 'Quarterly plan' },
  ],
  scope: '',
  includePrivate: false,
  exportJob: null,
  exports: [],
  importPath: '',
  check: null,
  checkError: null,
  intoNotebook: '',
  importJob: null,
};

const column = (c: StoryCtx, over: Partial<PortabilityViewProps>) => {
  const props = { ...base, ...over };
  const job = props.exportJob;
  if (c.hard && job?.path) props.exportJob = { ...job, path: c.str.path };
  return (
    <div className="st-panel" style={{ minWidth: 0 }}>
      <PortabilityView {...props} />
    </div>
  );
};

const check = {
  path: FOLDER,
  created_at: iso(120),
  scope: { kind: 'workspace' as const },
  counts: counts(),
  left_out: [{ what: 'Keys, tokens and passwords', why: 'Secrets never leave the place they are kept.' }],
};

export default defineStories({
  id: 'portability.settings',
  title: 'Export and import',
  minTile: [320, 760],
  maturity: 'draft',
  meta: { layer: 1, intent: 'write', attention: 'low' },
  contract: portabilitySettings,
  states: {
    noKey: na('Exporting and importing use no provider key.'),
    overBudget: na('They do not spend.'),
    modelUnavailable: na('They call no model.'),
    loading: na('The Settings block shows a skeleton until Core answers; that is the shared skeleton.'),
    offline: na('With Core away the app shows its own away state.'),

    empty: (c) => column(c, {}),
    exporting: (c) =>
      column(c, {
        exportJob: job({
          status: 'running',
          phase: 'Threads',
          done: 74,
          total: 212,
          path: null,
          finished_at: null,
          left_out: [],
          counts: counts({ threads: 74 }),
        }),
      }),
    exported: (c) => column(c, { exportJob: job({}), exports: exportsOnDisk }),
    partial: (c) =>
      column(c, {
        exports: exportsOnDisk,
        importPath: FOLDER,
        importJob: job({
          kind: 'import',
          already_here: 9,
          counts: counts({ threads: 203 }),
          left_out: [],
          skipped: [
            {
              what: 'notebooks/design-notes/threads/thr_01/messages.jsonl',
              why: 'It does not match its hash, so it was changed or damaged. It was skipped.',
            },
            { what: 'The source “brief.pdf”', why: 'It could not be added (Knowledge answered 503).' },
          ],
        }),
      }),
    cancelled: (c) =>
      column(c, {
        exportJob: job({
          status: 'cancelled',
          phase: 'Cancelled',
          path: null,
          left_out: [],
          counts: counts({ threads: 0 }),
        }),
      }),
    error: (c) =>
      column(c, {
        exportJob: job({
          status: 'failed',
          phase: 'Stopped',
          path: null,
          left_out: [],
          error: {
            code: 'system.disk_full',
            title: 'Not enough free disk space: needs ~1.4 GB, 300 MB free on drive C:',
            hint: 'Free some space on drive C: (empty the Recycle Bin, remove large downloads), then try again. Nothing was changed.',
          },
        }),
      }),
    private: (c) => column(c, { includePrivate: true, scope: '' }),
    importChecked: (c) => column(c, { exports: exportsOnDisk, importPath: FOLDER, check }),
    importing: (c) =>
      column(c, {
        exports: exportsOnDisk,
        importPath: FOLDER,
        importJob: job({
          kind: 'import',
          status: 'running',
          phase: 'Threads',
          done: 40,
          total: 212,
          finished_at: null,
          left_out: [],
          counts: counts({ threads: 40 }),
        }),
      }),
    imported: (c) =>
      column(c, {
        exports: exportsOnDisk,
        importPath: FOLDER,
        importJob: job({ kind: 'import', already_here: 2, left_out: [] }),
      }),
    refused: (c) =>
      column(c, {
        importPath: '/home/ana/exports/ancile-export-2027-02-01',
        checkError: {
          title: 'This export is from a newer NVX Ancile (format 2; this one reads up to 1)',
          hint: 'Update NVX Ancile, then import it again. Nothing was changed.',
        },
      }),
  },
});
