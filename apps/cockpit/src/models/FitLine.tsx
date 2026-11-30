/**
 * ------------------------------------------------------------------
 *  Title    |  The fit line
 *  Ref      |  roadmap W4 · packages/contracts/src/fit.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  "Fits", "Tight" or "Won't fit", with the numbers behind
 *           |  it, before a local model is pulled or a pod is made.
 *  How      |  fitEstimate() in contracts does the sums; this draws the
 *           |  verdict and the one sentence, and keeps the table of
 *           |  every precision behind "The numbers". hardwareMemory()
 *           |  turns what Core read of this computer into the memory a
 *           |  model could use: a card's own, Apple silicon's shared
 *           |  memory, an integrated card's borrowed share, or the
 *           |  processor's.
 *  Note     |  Quiet by default: one line is always shown; the other
 *           |  precisions sit in a disclosure. Sizes are estimates and
 *           |  the line says so.
 * ------------------------------------------------------------------
 */

import type { LocalHardware } from '@nvx/contracts';
import {
  FIT_WORDS,
  type FitEstimate,
  type FitMemory,
  type FitVerdict,
  memoryOfHardware,
} from '@nvx/contracts/fit';

const TONE: Record<FitVerdict, string> = { fits: 'ok', tight: 'warn', wont_fit: 'fail' };

/** The memory a model could use on this computer, as the fit sums want it. */
export function hardwareMemory(hw: LocalHardware, inUseGb = 0): FitMemory {
  const gpu = hw.gpu;
  return memoryOfHardware(
    {
      ram_gb: hw.ram_gb,
      // A card that reports no memory and is not Apple silicon borrows from the computer's.
      gpu: gpu
        ? {
            name: gpu.name,
            vram_gb: gpu.vram_gb,
            shared: gpu.shared,
            integrated: !gpu.shared && !gpu.vram_gb,
          }
        : null,
    },
    inUseGb,
  );
}

const gb = (n: number) => `${Math.round(n * 10) / 10} GB`;

/** The sentence without its leading "Fits: ", since the verdict is drawn as a word of its own. */
function lineOf(e: FitEstimate): string {
  const first = e.reasons[0] ?? '';
  const word = `${FIT_WORDS[e.verdict]}: `;
  return first.startsWith(word) ? first.slice(word.length) : first;
}

export function FitLine({ estimate, label }: { estimate: FitEstimate; label?: string }) {
  if (!estimate.quants.length) return null;
  const rest = estimate.reasons.slice(1);
  return (
    <div className="fit-line" data-verdict={estimate.verdict} data-tone={TONE[estimate.verdict]}>
      <p className="fit-line__main">
        <span className="fit-line__verdict">{FIT_WORDS[estimate.verdict]}</span> {lineOf(estimate)}
        {label ? <span className="mute"> {label}</span> : null}
      </p>
      {rest.length > 0 || estimate.quants.length > 1 ? (
        <details className="fit-line__more">
          <summary>The numbers</summary>
          {rest.map((r) => (
            <p key={r} className="fit-line__note">
              {r}
            </p>
          ))}
          <ul className="fit-line__quants">
            {estimate.quants.map((q) => (
              <li
                key={q.quant}
                data-tone={TONE[q.verdict]}
                data-chosen={q.quant === estimate.quant || undefined}
              >
                <code>{q.quant}</code>
                <span data-num>about {gb(q.need_gb)}</span>
                <span className="fit-line__q-verdict">{FIT_WORDS[q.verdict]}</span>
                {q.quant === estimate.suggested ? <span className="tag">Suggested</span> : null}
              </li>
            ))}
          </ul>
          <p className="mute fit-line__note">
            Estimates: weights plus room for the context window and the runtime. Real use varies by a few
            gigabytes.
          </p>
        </details>
      ) : null}
    </div>
  );
}
