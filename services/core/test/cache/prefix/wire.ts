/**
 * ------------------------------------------------------------------
 *  Title    |  A request as the model reads it, for golden-byte tests
 *  Ref      |  ROADMAP.md CA6 (CA6a) · docs/prompt-caching.md (The prefix guard)
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  Turn the request the Gateway hands a model client into
 *           |  text, in the order a provider reads it (tools, rules,
 *           |  snapshot, then every message as converted for the
 *           |  model), so a stored file can be compared with it byte
 *           |  for byte.
 *  How      |  `renderWire` prints each message's own words raw and
 *           |  every structured part (a tool call's arguments, a
 *           |  result) as compact JSON. Things that differ from run to
 *           |  run and never reach a provider as meaning (ids, a git
 *           |  commit, the clock) are replaced by a fixed token, so a
 *           |  golden changes only when what is sent changes.
 *  Note     |  `expectGolden` fails for a missing file (never writes
 *           |  one by itself). To accept a change on purpose, run the
 *           |  test with ANCILE_GOLDEN=update and read the diff.
 * ------------------------------------------------------------------
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ModelConfig } from '@nvx/contracts';
import { expect } from 'vitest';
import { toSdkMessages } from '../../../src/gateway/convert';
import type { ModelRequest } from '../../../src/gateway/types';

export const GOLDEN_DIR = join(dirname(fileURLToPath(import.meta.url)), 'golden');

/** Ids and shas that differ from run to run. */
const VOLATILE: [RegExp, string][] = [
  [/\b(thr|msg|run|epc|nbk|mem|call|src|chk|ses)_[0-9A-Z]{26}\b/g, '<$1_id>'],
  [/\b[0-7][0-9A-HJKMNP-TV-Z]{25}\b/g, '<ulid>'],
  [/\(commits? [0-9a-f]{7}(?:, [0-9a-f]{7})*\)/g, '(commit <sha>)'],
  // The nonce on an <untrusted> block: new for each block made, then stored with the message and repeated as it was.
  [/\bid=(\\*)"[0-9a-f]{8,}\1"/g, 'id=$1"<nonce>$1"'],
];

const fixed = (s: string) => {
  let out = s.replace(/\r\n/g, '\n');
  for (const [re, to] of VOLATILE) out = out.replace(re, to);
  return out;
};

const compact = (v: unknown) => JSON.stringify(v);

/** The tools block alone: name, description and schema of each declared tool, in the order sent. */
export function renderTools(req: ModelRequest): string {
  const tools = req.tools ?? [];
  return `${tools.map((t) => `- ${t.name}\n  ${t.description}\n  ${compact(t.inputSchema)}`).join('\n')}\n`;
}

/** A request, top to bottom. The tools are named and hashed here; `renderTools` has their full text. */
export function renderWire(req: ModelRequest, model: Pick<ModelConfig, 'capabilities'>): string {
  const tools = model.capabilities.includes('tools');
  const out: string[] = [];
  const declared = tools ? (req.tools ?? []) : [];
  const hash = createHash('sha256').update(compact(declared)).digest('hex').slice(0, 16);
  out.push(`## tools (${declared.length}, sha256 ${hash})`);
  out.push(declared.map((t) => t.name).join(', '));
  const [rules, snapshot] = req.systemBlocks ?? [req.system ?? '', null];
  out.push('## system: rules', rules);
  if (snapshot !== null) out.push('## system: snapshot', snapshot);
  out.push('## messages');
  const msgs = toSdkMessages(req.messages, { tools });
  msgs.forEach((m, i) => {
    out.push(`### ${i} ${m.role}`);
    if (typeof m.content === 'string') {
      out.push(m.content);
      return;
    }
    for (const p of m.content as { type: string }[]) {
      const x = p as unknown as Record<string, unknown>;
      if (p.type === 'text') out.push(String(x.text));
      else if (p.type === 'tool-call') out.push(`[tool-call ${x.toolName}] ${compact(x.input)}`);
      else if (p.type === 'tool-result') out.push(`[tool-result ${x.toolName}] ${compact(x.output)}`);
      else out.push(`[${p.type}] ${compact(x)}`);
    }
  });
  return `${fixed(out.join('\n'))}\n`;
}

/** Compare `actual` with the stored file `name`, byte for byte (line endings aside). */
export function expectGolden(name: string, actual: string): void {
  const path = join(GOLDEN_DIR, name);
  const text = fixed(actual);
  if (process.env.ANCILE_GOLDEN === 'update') {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    writeFileSync(path, text, 'utf8');
    return;
  }
  if (!existsSync(path))
    throw new Error(
      `No golden file ${name}. Run this test once with ANCILE_GOLDEN=update, read the file, and commit it.`,
    );
  const stored = readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
  expect(text, `${name} no longer matches what is sent (ANCILE_GOLDEN=update accepts it on purpose)`).toBe(
    stored,
  );
}
