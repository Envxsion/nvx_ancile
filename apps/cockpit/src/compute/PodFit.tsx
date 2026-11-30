/**
 * ------------------------------------------------------------------
 *  Title    |  Will it fit a GPU
 *  Ref      |  roadmap W4 · packages/contracts/src/fit.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Before a pod is created: pick a model size, a precision
 *           |  and a card (or several), and see Fits, Tight or Won't
 *           |  fit, with the smallest precision that would fit.
 *  How      |  A small form over fitEstimate() in contracts. No call to
 *           |  Core or the Controller: it is arithmetic on what you
 *           |  type, so it works before a key is saved.
 *  Note     |  The cards listed are common rental sizes; "Another size"
 *           |  takes the memory in GB. Nothing here creates a pod.
 * ------------------------------------------------------------------
 */

import { Input, Select } from '@nvx/aperture';
import { fitEstimate, VLLM_QUANTS } from '@nvx/contracts/fit';
import { useState } from 'react';
import { FitLine } from '../models/FitLine';

export const POD_GPUS: { id: string; label: string; vram_gb: number }[] = [
  { id: 'rtx4090', label: 'RTX 4090 (24 GB)', vram_gb: 24 },
  { id: 'l40s', label: 'L40S (48 GB)', vram_gb: 48 },
  { id: 'a6000', label: 'RTX A6000 (48 GB)', vram_gb: 48 },
  { id: 'a100', label: 'A100 (80 GB)', vram_gb: 80 },
  { id: 'h100', label: 'H100 (80 GB)', vram_gb: 80 },
];

export function PodFit({ defaultOpen = false }: { defaultOpen?: boolean }) {
  const [params, setParams] = useState('32');
  const [gpu, setGpu] = useState('rtx4090');
  const [custom, setCustom] = useState('16');
  const [count, setCount] = useState(1);
  const [quant, setQuant] = useState('awq');
  const card = POD_GPUS.find((g) => g.id === gpu);
  const vram = gpu === 'other' ? Number(custom) : (card?.vram_gb ?? 0);
  const b = Number(params);
  const ok = Number.isFinite(b) && b > 0 && Number.isFinite(vram) && vram > 0;
  const estimate = ok
    ? fitEstimate({
        params_b: b,
        context: 8_192,
        quants: VLLM_QUANTS,
        chosen: quant,
        memory: {
          kind: 'dedicated',
          total_gb: vram,
          count,
          label: gpu === 'other' ? `${vram} GB cards` : (card?.label.replace(/ \(.*/, '') ?? 'GPU'),
        },
      })
    : null;
  return (
    <details className="pod-fit" open={defaultOpen || undefined}>
      <summary>Will a model fit a GPU?</summary>
      <div className="pod-fit__body">
        <div className="pod-fit__fields">
          <label className="field">
            <span>Model size (billions of weights)</span>
            <Input
              inputMode="decimal"
              value={params}
              onChange={(e) => setParams(e.target.value)}
              aria-invalid={!ok || undefined}
            />
          </label>
          <label className="field">
            <span>Precision</span>
            <Select value={quant} onChange={(e) => setQuant(e.target.value)}>
              {VLLM_QUANTS.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.id}
                </option>
              ))}
            </Select>
          </label>
          <label className="field">
            <span>Card</span>
            <Select value={gpu} onChange={(e) => setGpu(e.target.value)}>
              {POD_GPUS.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.label}
                </option>
              ))}
              <option value="other">Another size</option>
            </Select>
          </label>
          {gpu === 'other' ? (
            <label className="field">
              <span>Memory per card (GB)</span>
              <Input inputMode="decimal" value={custom} onChange={(e) => setCustom(e.target.value)} />
            </label>
          ) : null}
          <label className="field">
            <span>Cards</span>
            <Select value={count} onChange={(e) => setCount(Number(e.target.value))}>
              {[1, 2, 4, 8].map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </Select>
          </label>
        </div>
        {estimate ? (
          <FitLine estimate={estimate} />
        ) : (
          <p className="mute">Give the model size and the card memory as numbers above zero.</p>
        )}
      </div>
    </details>
  );
}
