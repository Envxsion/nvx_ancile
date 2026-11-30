/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: starting as light
 *  Ref      |  PX1 · UR3 (contracts/pxDetails.ts)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A start in each state: some parts lit and some still
 *           |  coming, every part lit, and one that failed and stays
 *           |  dark with its reason.
 *  How      |  The real StartingLights from real rows (rowsOf over the
 *           |  health contract's own shape), drawn in a box of its
 *           |  own instead of over the window.
 * ------------------------------------------------------------------
 */

import type { ServiceHealthView } from '@nvx/contracts';
import { defineStories, na } from '../../testbed/gallery/define';
import { starting as contract } from '../contracts/pxDetails';
import { StartingLights } from './StartingLights';
import { rowsOf } from './startingState';

const svc = (service: string, over: Partial<ServiceHealthView> = {}): ServiceHealthView => ({
  service,
  status: 'ok',
  consecutive_failures: 0,
  last_ok_at: '2026-11-09T01:00:00.000Z',
  last_error: null,
  needs_attention: false,
  remediation: null,
  restarts: [],
  latency_ms: 12,
  restartable: false,
  ...over,
});

const coming = (service: string) =>
  svc(service, { status: 'down', last_ok_at: null, consecutive_failures: 0, latency_ms: null });

const draw = (services: ServiceHealthView[]) => (
  <StartingLights rows={rowsOf(services)} onOpen={() => undefined} contained />
);

export default defineStories({
  id: 'app.starting',
  contract,
  title: 'Starting as light',
  minTile: [360, 600],
  maturity: 'draft',
  meta: { layer: 4, intent: 'monitor', attention: 'low', variants: ['performance'] },
  states: {
    loading: na(
      'Until the first health reading arrives nothing is drawn; the screen appears only when a part is coming.',
    ),
    empty: na('Core is always listed, so the list is never empty.'),
    error: () =>
      draw([
        svc('postgres'),
        svc('knowledge', {
          status: 'down',
          last_ok_at: null,
          consecutive_failures: 4,
          last_error: 'Knowledge did not answer on port 8000.',
          remediation: 'Close the other program using port 8000, then start NVX Ancile again.',
        }),
      ]),
    partial: na('A part is lit, coming or dark; the list shows all three together in the rest state.'),
    cancelled: na('Open NVX Ancile leaves the screen at once; nothing is left half-done.'),
    offline: na('If Core cannot be reached the screen is not drawn; the connection banner says so.'),
    private: na('The start shows parts of the program, never a notebook.'),
    noKey: na('The start uses no model and no key.'),
    overBudget: na('The start spends nothing.'),
    modelUnavailable: na('The start does not call a model.'),

    rest: () => draw([svc('postgres'), coming('knowledge'), coming('controller')]),
    coming: () => draw([coming('postgres'), coming('knowledge')]),
    allLit: () => draw([svc('postgres'), svc('knowledge'), svc('controller')]),
    oneDark: () =>
      draw([
        svc('postgres'),
        svc('knowledge', {
          status: 'down',
          last_ok_at: null,
          consecutive_failures: 4,
          last_error: 'Knowledge did not answer on port 8000.',
          remediation: 'Close the other program using port 8000, then start NVX Ancile again.',
        }),
        coming('controller'),
      ]),
  },
});
