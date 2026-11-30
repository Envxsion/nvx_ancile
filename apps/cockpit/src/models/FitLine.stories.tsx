/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: fit line
 *  Ref      |  LI1 · roadmap W4, GW2, PV5 · docs/testing.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Fits, tight, will not fit, shared memory, Apple silicon, a precision that saves it.
 *  How      |  A story over the pure view, so it needs no Core. The
 *           |  hard data brings long names and ids to measure.
 * ------------------------------------------------------------------
 */

import { type FitMemory, fitEstimate, OLLAMA_QUANTS, VLLM_QUANTS } from '@nvx/contracts/fit';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { FitLine } from './FitLine';

/* ---- the fit line --------------------------------------------------------- */

function fit(memory: FitMemory, o: { params?: number; chosen?: string; vllm?: boolean } = {}) {
  const estimate = fitEstimate({
    params_b: o.params ?? 8,
    context: 8_192,
    quants: o.vllm ? VLLM_QUANTS : OLLAMA_QUANTS,
    chosen: o.chosen ?? 'q4_K_M',
    memory,
    system_gb: 32,
  });
  return (
    <div style={{ padding: 8, maxWidth: 520 }}>
      <FitLine estimate={estimate} />
    </div>
  );
}

const CARD = (c: StoryCtx, gb: number): FitMemory => ({
  kind: 'dedicated',
  total_gb: gb,
  label: c.hard ? c.str.model : 'RTX 4070',
});

export default defineStories({
  id: 'models.fit-line',
  title: 'Fit line',
  minTile: [300, 160],
  maturity: 'draft',
  meta: { layer: 2, intent: 'read', attention: 'low' },
  states: {
    loading: na('The line is arithmetic on numbers already on screen; there is nothing to wait for.'),
    empty: na('With no weights count or no hardware read, the line is not drawn at all.'),
    error: na('A guess cannot fail; an unknown hardware simply draws no line.'),
    partial: (c) => fit(CARD(c, 12), { params: 14, chosen: 'q8_0' }),
    cancelled: na('Choosing a precision applies at once; there is nothing in flight.'),
    offline: na('The line is worked out in the browser and needs no connection.'),
    private: na('Where a model runs does not change whether it fits.'),
    noKey: na('A local model needs no key.'),
    overBudget: na('A local model costs nothing to run.'),
    modelUnavailable: na('The line is about the computer, not about a model being up.'),

    fits: (c) => fit(CARD(c, 24)),
    tight: (c) => fit(CARD(c, 6), { params: 8, chosen: 'q4_K_M' }),
    wontFit: (c) => fit(CARD(c, 4), { params: 32, chosen: 'q8_0' }),
    appleSilicon: (c) =>
      fit({ kind: 'unified', total_gb: 16, label: c.hard ? c.str.model : 'Apple silicon' }),
    sharedMemory: (c) =>
      fit({ kind: 'shared', total_gb: 16, label: c.hard ? c.str.model : 'Intel UHD Graphics' }),
    processorOnly: () => fit({ kind: 'system', total_gb: 16, label: 'This computer' }, { params: 14 }),
    inUse: (c) => fit({ ...CARD(c, 12), in_use_gb: 5 }, { params: 8, chosen: 'q8_0' }),
    smallerFits: (c) => fit(CARD(c, 10), { params: 14, chosen: 'fp16' }),
    severalCards: (c) =>
      fit(
        { kind: 'dedicated', total_gb: 24, count: 4, label: c.hard ? c.str.model : 'RTX 4090' },
        {
          params: 70,
          vllm: true,
          chosen: 'awq',
        },
      ),
  },
});
