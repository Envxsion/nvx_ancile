/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: What Auto decided
 *  Ref      |  AZ1 · contracts/autonomy.ts autoDecided
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The closed line under Auto review, closed and open, and
 *           |  open with a step the run's Undo can still put back. It
 *           |  draws nothing when Auto decided nothing, so the states
 *           |  that would draw nothing say so.
 *  How      |  `rest` draws the whole block as Settings does, reading
 *           |  GET /permissions/auto/summary (answered here, and put in
 *           |  the query cache so it paints at once). `open` and
 *           |  `undoOffered` draw the view on its own with fixed data
 *           |  and open the disclosure with a real click.
 * ------------------------------------------------------------------
 */

import type { AutoSummary } from '@nvx/contracts';
import type { ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import { autoDecided } from '../contracts/autonomy';
import { AutoDecided, AutoDecidedView } from './AutoDecided';

const SUMMARY: AutoSummary = {
  since: '2026-12-01T21:00:00.000Z',
  until: '2026-12-02T21:00:00.000Z',
  counts: { acted: 2, declined: 2, refused: 1 },
  items: [
    {
      id: 'dec_1',
      at: '2026-12-02T08:10:00.000Z',
      settled: 'acted',
      action: 'fs.delete',
      what: '/workspace/notes/old.md',
      why: 'It deletes inside the project. A checkpoint was taken first, so Undo can put it back.',
      run_id: 'run_1',
      undoable: true,
      rule: null,
    },
    {
      id: 'dec_2',
      at: '2026-12-02T08:05:00.000Z',
      settled: 'acted',
      action: 'fs.read',
      what: '/home/me/other/notes.txt',
      why: 'It reads outside the workspace. A model checked it against the task and it fits.',
      run_id: 'run_1',
      undoable: false,
      rule: null,
    },
    {
      id: 'dec_3',
      at: '2026-12-02T07:40:00.000Z',
      settled: 'declined',
      action: 'shell.exec',
      what: 'git push --force origin main',
      why: 'It force-pushes, and your own words did not ask for that.',
      run_id: 'run_2',
      undoable: false,
      rule: 'az.force_push',
    },
    {
      id: 'dec_4',
      at: '2026-12-02T07:30:00.000Z',
      settled: 'declined',
      action: 'email.send',
      what: 'email:to/pat@example.com',
      why: 'No second model was there to check it, and your own words did not name it.',
      run_id: 'run_2',
      undoable: false,
      rule: null,
    },
    {
      id: 'dec_5',
      at: '2026-12-02T07:00:00.000Z',
      settled: 'refused',
      action: 'http.post',
      what: 'https://example.com/hook',
      why: 'It holds or would send a secret (a key, token or password). Auto never sends a secret out.',
      run_id: 'run_3',
      undoable: false,
      rule: 'az.secret_out',
    },
  ],
};

/** The block sits inside the host Settings gives every panel (routes/settings/panels.tsx). */
const hosted = (v: ReactNode) => <div className="st-panel">{v}</div>;
const OPEN = [{ do: 'click', target: '.auto-decided > summary' }] as const;

export default defineStories({
  id: 'auto.decided',
  title: 'What Auto decided',
  minTile: [320, 640],
  maturity: 'draft',
  meta: { layer: 1, intent: 'inspect', attention: 'none' },
  contract: autoDecided,
  states: {
    loading: na('It draws nothing until it has read: no skeleton and no placeholder words (QU1).'),
    empty: na('It draws nothing at all when Auto decided nothing (QU1): there is no closed line to show.'),
    error: na('A failed read draws nothing: a quiet list has no message to show for itself.'),
    partial: na('The list is read whole, or not at all.'),
    cancelled: na('There is nothing to start, so nothing to cancel.'),
    offline: na('Core away reads as a failed read: it draws nothing.'),
    private: na('The same list in a private notebook: it holds addresses and reasons, never text.'),
    noKey: na('It reads Core only; it needs no key.'),
    overBudget: na('It spends nothing.'),
    modelUnavailable: na('It asks no model.'),

    // The whole block, as Settings draws it: it reads the last day from Core, and that one call is answered here.
    rest: (ctx) => {
      ctx.query(['auto', 'summary'], SUMMARY);
      ctx.api('GET', '/permissions/auto/summary', SUMMARY);
      return hosted(<AutoDecided />);
    },
    open: {
      render: () => hosted(<AutoDecidedView summary={SUMMARY} />),
      play: [...OPEN],
    },
    undoOffered: {
      render: () =>
        hosted(
          <AutoDecidedView
            summary={{
              ...SUMMARY,
              counts: { acted: 1, declined: 0, refused: 0 },
              items: SUMMARY.items.slice(0, 1),
            }}
          />,
        ),
      play: [...OPEN],
    },
  },
});
