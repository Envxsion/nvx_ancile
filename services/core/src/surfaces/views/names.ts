/**
 * ------------------------------------------------------------------
 *  Title    |  Views: a model's name, as a person reads it
 *  Ref      |  roadmap DI1 · PX3 item 2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A chart or a headline never shows `z-ai__glm-5.3-flash`
 *           |  or `claude-opus-5-5`. It shows what Usage and the status
 *           |  bar show: the model catalogue's display name ("GLM 5.3
 *           |  Flash"). Where the catalogue has none, a tidied id.
 *  How      |  The catalogue is the gateway's model registry; wiring
 *           |  hands its lookup here once (setModelNames). A name the
 *           |  catalogue gives back as the raw id counts as none.
 *  Note     |  A module-level lookup, because a view's run function
 *           |  has no handle on the registry and main.ts is at its
 *           |  line limit. It is a read-only function, set once.
 * ------------------------------------------------------------------
 */

export type ModelNameLookup = (id: string) => string | null | undefined;

let lookup: ModelNameLookup | null = null;

/** Wiring hands the model catalogue's display-name lookup here, once. */
export function setModelNames(fn: ModelNameLookup | null): void {
  lookup = fn;
}

const UPPER = new Set(['gpt', 'glm', 'llm', 'xai', 'ai', 'vl', 'moe']);

/** "z-ai__glm-5.3-flash" is "GLM 5.3 Flash" and "claude-opus-5-5" is "Claude Opus 5.5". */
export function tidyModelId(id: string): string {
  const bare = id.startsWith('claude-code/') ? id.slice('claude-code/'.length) : id;
  const tail = (bare.split('/').at(-1) ?? bare).split('__').at(-1) ?? bare;
  const parts = tail
    .replace(/:latest$/, '')
    .split(/[-_\s]+/)
    .filter((w) => w && !/^\d{8}$/.test(w));
  const out: string[] = [];
  for (const w of parts) {
    const prev = out.at(-1);
    // "5-5" is the version 5.5: two short whole numbers in a row.
    if (prev && /^\d{1,2}$/.test(prev) && /^\d{1,2}$/.test(w)) out[out.length - 1] = `${prev}.${w}`;
    else out.push(w);
  }
  const words = out.map((w) => {
    if (UPPER.has(w)) return w.toUpperCase();
    if (/^v\d/.test(w)) return w.toUpperCase();
    return /^[a-z]+$/.test(w) ? w.charAt(0).toUpperCase() + w.slice(1) : w;
  });
  return words.join(' ') || id;
}

/** The name a person reads for a model id: the catalogue's, else a tidied id. */
export function modelDisplayName(id: string | null | undefined): string {
  if (!id) return 'Unknown model';
  const bare = id.startsWith('claude-code/') ? id.slice('claude-code/'.length) : id;
  for (const key of id === bare ? [id] : [id, bare]) {
    const n = lookup?.(key)?.trim();
    if (n && n !== key && n !== id) return n;
  }
  return tidyModelId(id);
}
