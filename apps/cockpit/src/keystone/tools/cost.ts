/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone tools: what tokens cost, and will it fit
 *  Ref      |  K2a · K2a §3 · contracts/fit.ts (W4)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  "200k tokens on Sonnet 5.5" says what that costs as
 *           |  input and as output, from the model's own price in your
 *           |  model list. "Will a 70b fit" and "does qwen 32b q4 fit
 *           |  my card" say Fits, Tight or Won't fit, from the model's
 *           |  size and precision and this computer's memory as Compute
 *           |  reports it.
 *  How      |  The cost is tokens / 1,000,000 × the price per million,
 *           |  for input and for output; a model with no price per
 *           |  token (a plan, a local model) says so. The model is
 *           |  found with Keystone's matcher over your models' names.
 *           |  The fit is contracts' fitEstimate over Ollama's
 *           |  precisions, the one asked for or the most precise that
 *           |  fits.
 *  Note     |  Both are estimates and say so. Nothing is asked of a
 *           |  provider.
 * ------------------------------------------------------------------
 */

import { FIT_WORDS, fitEstimate, memoryOfHardware, OLLAMA_QUANTS } from '@nvx/contracts/fit';
import { match } from '../match';
import { formatNumber, type ToolAnswer, type ToolCtx, type ToolModel } from './types';

const SCALE: Readonly<Record<string, number>> = {
  k: 1e3,
  thousand: 1e3,
  m: 1e6,
  mn: 1e6,
  million: 1e6,
  b: 1e9,
};

const COST_RE =
  /^(?:(?:what (?:does|do|would) |how much (?:is|are|would|does|do|for) |cost of |price of |cost for )\s*)?(\d+(?:[.,]\d+)?)\s*(k|thousand|m|mn|million|b)?\s*(input |output )?tokens?\s+(?:on|with|for|in|using|via|of)\s+(.+?)(?:\s+cost)?\??$/i;

/** "$0.60", "$0.0042", "under $0.0001". */
export function usd(n: number): string {
  if (n === 0) return '$0.00';
  if (n < 0.0001) return 'under $0.0001';
  if (n < 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function bestModel(
  name: string,
  models: readonly ToolModel[],
): { model: ToolModel; also: ToolModel[] } | null {
  const scored = models
    .map((m) => ({
      m,
      s: Math.max(match(name, { title: m.name }).score, match(name, { title: m.id }).score * 0.95),
    }))
    .filter((x) => x.s >= 0.55)
    .sort((a, b) => b.s - a.s);
  const best = scored[0];
  if (!best) return null;
  return {
    model: best.m,
    also: scored
      .slice(1, 3)
      .filter((x) => best.s - x.s < 0.05)
      .map((x) => x.m),
  };
}

export function cost(query: string, ctx: ToolCtx): ToolAnswer | null {
  const m = COST_RE.exec(query.trim());
  if (!m) return null;
  const tokens = Number((m[1] as string).replace(',', '.')) * (SCALE[(m[2] ?? '').toLowerCase()] ?? 1);
  const name = (m[4] as string).trim();
  if (!Number.isFinite(tokens) || tokens <= 0) return null;
  const found = bestModel(name, ctx.models);
  if (!found)
    return {
      tool: 'cost',
      title: `No model in your list matches “${name}”`,
      detail: 'Add it in Settings › Models, or try its name as the model list shows it.',
      problem: true,
    };
  const { model, also } = found;
  const count = `${formatNumber(tokens)} tokens`;
  const price = model.price;
  if (!price || (price.in === 0 && price.out === 0))
    return {
      tool: 'cost',
      title: `${model.name} has no price per token`,
      detail: 'A plan or a model on your own computer: it is not charged per token.',
    };
  const input = (tokens / 1e6) * price.in;
  const output = (tokens / 1e6) * price.out;
  const which = (m[3] ?? '').trim();
  const title =
    which === 'input'
      ? `${usd(input)} as input on ${model.name}`
      : which === 'output'
        ? `${usd(output)} as output on ${model.name}`
        : `${usd(input)} as input, ${usd(output)} as output on ${model.name}`;
  return {
    tool: 'cost',
    title,
    detail: `${count} at ${usd(price.in)} in and ${usd(price.out)} out per million, from your model list. An estimate.${
      also.length ? ` Also close: ${also.map((a) => a.name).join(', ')}.` : ''
    }`,
    copy: which === 'output' ? usd(output) : usd(input),
  };
}

const QUANT_ALIASES: Readonly<Record<string, string>> = {
  q4: 'q4_K_M',
  q4_k_m: 'q4_K_M',
  '4bit': 'q4_K_M',
  '4 bit': 'q4_K_M',
  int4: 'q4_K_M',
  q5: 'q5_K_M',
  q5_k_m: 'q5_K_M',
  q8: 'q8_0',
  q8_0: 'q8_0',
  '8bit': 'q8_0',
  '8 bit': 'q8_0',
  int8: 'q8_0',
  fp16: 'fp16',
  f16: 'fp16',
  bf16: 'fp16',
  '16bit': 'fp16',
};

const FIT_RE = /\b(fit|fits|run|runs)\b/;
const PARAMS_RE = /(\d+(?:\.\d+)?)\s*b\b/;
const QUANT_RE = /\b(q[458](?:_k_m|_0)?|fp16|f16|bf16|int[48]|[48] ?bit|16bit)\b/;

export function willFit(query: string, ctx: ToolCtx): ToolAnswer | null {
  const q = query.trim().toLowerCase();
  if (!FIT_RE.test(q)) return null;
  const p = PARAMS_RE.exec(q);
  if (!p) return null;
  const params = Number(p[1]);
  if (!(params > 0 && params < 2000)) return null;
  const qm = QUANT_RE.exec(q);
  const chosen = qm
    ? (QUANT_ALIASES[(qm[1] as string).replace(/\s/g, '')] ?? QUANT_ALIASES[qm[1] as string] ?? null)
    : null;
  if (!ctx.hardware)
    return {
      tool: 'fit',
      title: 'This computer’s memory is not known yet',
      detail: 'Open Settings › Models › Your models once, so Compute can read it, then ask again.',
      problem: true,
    };
  const memory = memoryOfHardware({
    ram_gb: ctx.hardware.ram_gb,
    gpu: ctx.hardware.gpu
      ? {
          name: ctx.hardware.gpu.name,
          vram_gb: ctx.hardware.gpu.vram_gb,
          shared: ctx.hardware.gpu.shared,
          integrated: !ctx.hardware.gpu.shared && !ctx.hardware.gpu.vram_gb,
        }
      : null,
  });
  const e = fitEstimate({
    params_b: params,
    quants: OLLAMA_QUANTS,
    chosen: chosen ?? undefined,
    memory,
    system_gb: ctx.hardware.ram_gb,
  });
  // Without a precision asked for, answer for the most precise one that fits.
  const pick = chosen
    ? e
    : e.suggested
      ? fitEstimate({
          params_b: params,
          quants: OLLAMA_QUANTS,
          chosen: e.suggested,
          memory,
          system_gb: ctx.hardware.ram_gb,
        })
      : e;
  const line = pick.reasons[0] ?? '';
  return {
    tool: 'fit',
    title: `${FIT_WORDS[pick.verdict]}: a ${formatNumber(params)}b model at ${pick.quant}`,
    detail: `${line.replace(/^[^:]+:\s*/, '')} ${pick.reasons.slice(1).join(' ')} An estimate.`.trim(),
  };
}
