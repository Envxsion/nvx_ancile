/**
 * ------------------------------------------------------------------
 *  Title    |  Views: what this computer has, and which models fit it
 *  Ref      |  K4 · DI3c · spec DI3 §3.3 (`computer.*`), §6.2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Answer "what is using the disk?" and "will this model
 *           |  fit?" from what NVX Ancile already measures for its own
 *           |  guards and model fitting: the computer's memory, its
 *           |  graphics card, the free disk where models live, how much
 *           |  memory Core itself holds, and the local-model catalogue's
 *           |  own fit verdicts. Nothing new is collected.
 *  How      |  Two plain modules, each a declaration (id, title, shape,
 *           |  params, phrases, a sample) and a data function over
 *           |  LocalModelsView (localmodels/service.ts view()), in the
 *           |  shapes the data kinds read (`figures`, `rows`). The
 *           |  registry line that registers them is the one view
 *           |  registration the merge makes: `registry.register({
 *           |  ...computerViews.resources, findings: [], marks: [] },
 *           |  (_p, ctx) => computerViews.resources.run(...))`.
 *  Note     |  Nothing here reads a process list, a file name or
 *           |  anything on the screen: anything else on screen is K4b's
 *           |  "explain this", a capture made each time. A figure that
 *           |  cannot be read is left out, never guessed. A private
 *           |  scope is the only scope there is for these: no digest of
 *           |  them goes to a hosted model (`privateRule: never`).
 * ------------------------------------------------------------------
 */

import type { LocalModelsView } from '@nvx/contracts';
import { z } from 'zod';

const GB = 1024 ** 3;

export interface ComputerFigureItem {
  id: string;
  label: string;
  value: number;
  format: 'bytes' | 'number';
}

export interface ComputerFigures {
  shape: 'figures';
  items: ComputerFigureItem[];
}

export type ComputerCell = string | number | boolean | null;

export interface ComputerRows {
  shape: 'rows';
  columns: { id: string; label: string; format: 'text' | 'bytes'; align?: 'start' | 'end' }[];
  rows: Record<string, ComputerCell>[];
  total: number;
}

const VERDICT = {
  good: 'Runs well',
  slow: 'Runs slowly',
  no: 'Will not fit',
  unknown: 'Cannot be told from here',
} as const;

/** What this computer has, and what Core itself is holding. A figure that cannot be read is left out. */
export function computerResources(
  view: Pick<LocalModelsView, 'hardware'>,
  mem: Pick<NodeJS.MemoryUsage, 'rss'> = process.memoryUsage(),
): ComputerFigures {
  const hw = view.hardware;
  const items: ComputerFigureItem[] = [
    { id: 'memory', label: 'Memory in this computer', value: hw.ram_gb * GB, format: 'bytes' },
  ];
  if (hw.gpu?.vram_gb != null)
    items.push({
      id: 'gpu',
      label: `Graphics memory (${hw.gpu.name})`,
      value: hw.gpu.vram_gb * GB,
      format: 'bytes',
    });
  if (hw.disk_free_gb !== null)
    items.push({
      id: 'disk',
      label: `Free disk${hw.disk_where ? ` (${hw.disk_where})` : ''}`,
      value: hw.disk_free_gb * GB,
      format: 'bytes',
    });
  items.push({ id: 'core', label: 'NVX Ancile is using', value: mem.rss, format: 'bytes' });
  return { shape: 'figures', items };
}

/** Each model the catalogue lists, with the verdict it already computed for this computer. */
export function computerFit(view: Pick<LocalModelsView, 'items'>): ComputerRows {
  const order = Object.values(VERDICT);
  const rows = view.items
    .filter((m) => m.kind === 'chat')
    .map((m) => ({
      id: m.id,
      model: m.name,
      size: m.size_gb * GB,
      fit: VERDICT[m.fit.verdict],
      why: m.fit.reasons[0] ?? '',
      installed: m.installed,
    }))
    // What is here first, then what runs best, then the catalogue's own order.
    .sort((a, b) => Number(b.installed) - Number(a.installed) || order.indexOf(a.fit) - order.indexOf(b.fit))
    .map(({ model, size, fit, why }) => ({ model, size, fit, why }));
  return {
    shape: 'rows',
    columns: [
      { id: 'model', label: 'Model', format: 'text' },
      { id: 'size', label: 'Download', format: 'bytes', align: 'end' },
      { id: 'fit', label: 'On this computer', format: 'text' },
      { id: 'why', label: 'Why', format: 'text' },
    ],
    rows,
    total: rows.length,
  };
}

export interface ComputerViewDeps {
  /** The local-model service's own view (hardware, the catalogue and each model's fit). */
  local(): Promise<LocalModelsView>;
}

const none = z.object({}).strict();
const params = {
  safeParse: (raw: unknown) => {
    const r = none.safeParse(raw);
    return r.success
      ? { success: true as const, data: r.data as Record<string, unknown> }
      : { success: false as const };
  },
};

/** The two views, declared once. Everything a registry definition holds except `findings` and `marks` (both empty). */
export const computerViews = {
  resources: {
    id: 'computer.resources',
    title: 'What this computer has and NVX Ancile uses',
    shape: 'figures' as const,
    kinds: ['figures'] as const,
    params,
    paramsGuide: 'computer.resources {}: memory, graphics memory, free disk and what NVX Ancile is using',
    rowCap: 8,
    privateRule: 'never' as const,
    phrases: ['what is using the disk', 'how much memory is free', 'what resources is ancile using'],
    describe: () => 'What this computer has and what NVX Ancile is using',
    sample: {
      shape: 'figures' as const,
      items: [
        { id: 'memory', label: 'Memory in this computer', value: 32 * GB, format: 'bytes' as const },
        { id: 'gpu', label: 'Graphics memory (RTX 4080)', value: 16 * GB, format: 'bytes' as const },
        { id: 'disk', label: 'Free disk (C:)', value: 412 * GB, format: 'bytes' as const },
        { id: 'core', label: 'NVX Ancile is using', value: 300 * 1024 ** 2, format: 'bytes' as const },
      ],
    } satisfies ComputerFigures,
    run: async (d: ComputerViewDeps) => computerResources(await d.local()),
  },
  fit: {
    id: 'computer.fit',
    title: 'Which models fit this computer',
    shape: 'rows' as const,
    kinds: ['table'] as const,
    params,
    paramsGuide: 'computer.fit {}: each local model, and whether it runs well, slowly or not at all here',
    rowCap: 60,
    privateRule: 'never' as const,
    phrases: ['will this model fit', 'which models fit', 'which models can i run'],
    describe: () => 'Which models fit this computer',
    columns: [
      { id: 'model', label: 'Model', format: 'text' as const },
      { id: 'size', label: 'Download', format: 'bytes' as const, align: 'end' as const },
      { id: 'fit', label: 'On this computer', format: 'text' as const },
      { id: 'why', label: 'Why', format: 'text' as const },
    ],
    defaultColumns: ['model', 'size', 'fit', 'why'],
    sample: {
      shape: 'rows' as const,
      columns: [
        { id: 'model', label: 'Model', format: 'text' as const },
        { id: 'size', label: 'Download', format: 'bytes' as const, align: 'end' as const },
        { id: 'fit', label: 'On this computer', format: 'text' as const },
        { id: 'why', label: 'Why', format: 'text' as const },
      ],
      rows: [
        {
          model: 'Qwen3 8B',
          size: 4.7 * GB,
          fit: 'Runs well',
          why: 'Fits on your graphics card (RTX 4080, 16 GB).',
        },
        { model: 'Qwen3 32B', size: 19 * GB, fit: 'Runs slowly', why: 'Too big for your graphics card.' },
      ],
      total: 2,
    } satisfies ComputerRows,
    run: async (d: ComputerViewDeps) => computerFit(await d.local()),
  },
};
