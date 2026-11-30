/**
 * ------------------------------------------------------------------
 *  Title    |  Versions of a source: replace, compare, use again
 *  Ref      |  spec SR2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Replace a file, use an earlier version again, and the
 *           |  small pure helpers the card, viewer and citation card
 *           |  share: which version a citation quoted, sizes, and the
 *           |  rows of a comparison.
 *  How      |  A replace uploads with XHR for progress; the card shows
 *           |  the usual reading progress at once. The answers are
 *           |  toasts: "No changes found", or "Replacing <title>" with
 *           |  Undo, then "<title> is now version N" with Show changes
 *           |  when Core's source.version.replaced event arrives.
 * ------------------------------------------------------------------
 */

import type { DiffHunk, ReplaceResult, Source, SourceDiff, SourceVersion } from '@nvx/contracts';
import { notify } from '../state/notify';
import { useUi } from '../state/ui';
import { API_BASE, ApiCallError, api, newTraceparent } from './api';
import { keys } from './data';
import { toSourceView } from './mappers';
import { queryClient } from './query';
import type { SourceView } from './types';

/* ---- Pure helpers ------------------------------------------------------- */

/** The version inside a chunk id (`src_ab12:3:17` is 3); null for any other kind of id. */
export function versionOfChunkId(chunkId: string): number | null {
  const m = /^[A-Za-z0-9_-]+:(\d+):\d+$/.exec(chunkId);
  const v = m ? Number(m[1]) : Number.NaN;
  return Number.isInteger(v) && v > 0 ? v : null;
}

/** The version a citation quoted: its own field, else the one in its chunk id, else unknown. */
export function citedVersionOf(ref: {
  version?: number | null | undefined;
  chunk_id: string;
}): number | null {
  return ref.version != null && ref.version > 0 ? ref.version : versionOfChunkId(ref.chunk_id);
}

/** 1536 is "2 KB", 38 million is "38 MB". */
export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  if (n < 1024 * 1024 * 1024) {
    const mb = n / (1024 * 1024);
    return `${mb < 10 ? Math.round(mb * 10) / 10 : Math.round(mb)} MB`;
  }
  return `${Math.round((n / (1024 * 1024 * 1024)) * 10) / 10} GB`;
}

/** A short type for the list: the file's extension, else the end of its media type. */
export function versionKind(v: Pick<SourceVersion, 'filename' | 'mime'>): string | null {
  const ext = v.filename?.includes('.') ? v.filename.split('.').pop() : null;
  if (ext && ext.length <= 5) return ext.toUpperCase();
  const sub = v.mime?.split('/').pop()?.split(';')[0];
  return sub && sub.length <= 12 ? sub.toUpperCase() : null;
}

/** "+312 −40 words", or null when the version was too long to count (or is the first). */
export function changeWords(v: Pick<SourceVersion, 'added_words' | 'removed_words'>): string | null {
  if (v.added_words == null || v.removed_words == null) return null;
  return `+${v.added_words} −${v.removed_words} words`;
}

export type DiffRow = { kind: 'fold'; blocks: number } | { kind: 'change'; hunk: DiffHunk; index: number };

/** A comparison as rows: unchanged runs fold, every other hunk is a change with its place among the changes. */
export function diffRows(diff: Pick<SourceDiff, 'hunks'>): DiffRow[] {
  let index = 0;
  return diff.hunks.map((h): DiffRow => {
    if (h.kind === 'same') return { kind: 'fold', blocks: h.blocks };
    return { kind: 'change', hunk: h, index: index++ };
  });
}

/* ---- Actions ------------------------------------------------------------ */

function report(error: unknown, what: string): void {
  if (error instanceof ApiCallError)
    notify({ level: 'error', title: error.body.error.title, body: error.body.error.hint });
  else
    notify({
      level: 'error',
      title: `${what} didn't reach Core`,
      body: 'Check that NVX Ancile is running, then try again.',
    });
}

function patchCached(sourceId: string, patch: Partial<SourceView>): void {
  for (const [key, list] of queryClient.getQueriesData<SourceView[]>({ queryKey: ['sources'] }))
    if (list?.some((s) => s.id === sourceId))
      queryClient.setQueryData(
        key,
        list.map((s) => (s.id === sourceId ? { ...s, ...patch } : s)),
      );
}

export function refreshVersions(sourceId: string): void {
  void queryClient.invalidateQueries({ queryKey: ['sources'] });
  void queryClient.invalidateQueries({ queryKey: keys.source(sourceId) });
  void queryClient.invalidateQueries({ queryKey: keys.sourceVersions(sourceId) });
}

/** Take the replacement back while it is still being read ("Undo"), or dismiss a failed one ("Dismiss"). */
export async function cancelReplace(sourceId: string): Promise<boolean> {
  try {
    await api.post<Source>(`/sources/${sourceId}/replace/cancel`);
    refreshVersions(sourceId);
    return true;
  } catch (error) {
    report(error, 'Undoing the replacement');
    refreshVersions(sourceId);
    return false;
  }
}

/** The toast for a replace or "Use this version" answer. */
export function announceReplace(title: string, sourceId: string, r: ReplaceResult): void {
  refreshVersions(sourceId);
  if (r.unchanged) {
    notify({ level: 'info', title: r.message ?? 'No changes found.' });
    return;
  }
  notify({
    id: `replace-${sourceId}`,
    level: 'info',
    title: `Replacing ${title}`,
    body: 'The current version keeps answering until the new one is read.',
    undo: () => void cancelReplace(sourceId),
    ttlMs: 10_000,
  });
}

/** Core says the new version is the one answers read now. */
export function announceReplaced(
  title: string,
  e: { source_id: string; from_version: number; to_version: number },
): void {
  notify({
    id: `replace-${e.source_id}`,
    category: 'sources',
    level: 'success',
    title: `${title} is now version ${e.to_version}`,
    action: {
      label: 'Show changes',
      run: () =>
        useUi.getState().openViewer({
          sourceId: e.source_id,
          view: 'versions',
          from: e.from_version,
          to: e.to_version,
        }),
    },
  });
}

/** Upload the new file for a source, with progress on its card, then say what happened. */
export function replaceFile(
  source: Pick<SourceView, 'id' | 'title' | 'version'>,
  file: File,
): Promise<ReplaceResult | null> {
  const xhr = new XMLHttpRequest();
  const form = new FormData();
  form.append('file', file, file.name);
  const settleCard = () => refreshVersions(source.id);
  return new Promise((resolve) => {
    patchCached(source.id, {
      status: 'extracting',
      detail: `Uploading ${file.name}`,
      progress: 0,
      replacing: true,
      pendingVersion: (source.version ?? 0) + 1,
    });
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) patchCached(source.id, { progress: e.loaded / e.total });
    };
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* not JSON */
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        const r = body as ReplaceResult;
        patchCached(source.id, toSourceView(r.source));
        announceReplace(source.title, source.id, r);
        resolve(r);
        return;
      }
      const err = (body as { error?: { title?: string; hint?: string } } | null)?.error;
      notify({
        level: 'error',
        title: err?.title ?? `${file.name} could not replace ${source.title}`,
        body: err?.hint ?? 'The current version is still in use. Check the file opens, then try again.',
      });
      settleCard();
      resolve(null);
    };
    xhr.onerror = () => {
      report(null, `Uploading ${file.name}`);
      settleCard();
      resolve(null);
    };
    xhr.onabort = () => {
      settleCard();
      resolve(null);
    };
    xhr.open('POST', `${API_BASE}/sources/${encodeURIComponent(source.id)}/replace`);
    xhr.setRequestHeader('traceparent', newTraceparent().header);
    xhr.setRequestHeader('accept', 'application/json');
    xhr.send(form);
  });
}

/** Open the browser's file picker at once; the chosen file replaces the source. */
export function pickAndReplace(source: Pick<SourceView, 'id' | 'title' | 'version'>): void {
  const input = document.createElement('input');
  input.type = 'file';
  input.onchange = () => {
    const file = input.files?.[0];
    if (file) void replaceFile(source, file);
  };
  input.click();
}

/** S5: new text for a pasted-text source, saved as a new version (citations to the old one show "changed"). */
export async function editText(
  source: Pick<SourceView, 'id' | 'title'>,
  text: string,
): Promise<ReplaceResult | null> {
  try {
    const r = await api.post<ReplaceResult>(`/sources/${source.id}/edit`, { text });
    patchCached(source.id, toSourceView(r.source));
    announceReplace(source.title, source.id, r);
    return r;
  } catch (error) {
    report(error, 'Saving the edit');
    return null;
  }
}

/** "Use this version": an earlier version is read again as a new one. */
export async function reuseVersion(
  source: Pick<SourceView, 'id' | 'title'>,
  version: number,
): Promise<ReplaceResult | null> {
  try {
    const r = await api.post<ReplaceResult>(`/sources/${source.id}/versions/${version}/use`);
    patchCached(source.id, toSourceView(r.source));
    announceReplace(source.title, source.id, r);
    return r;
  } catch (error) {
    report(error, 'Using that version');
    return null;
  }
}

/**
 * Open the current version of a source at the passage an older version quoted, when its text is still
 * there word for word; otherwise just the current version.
 */
export async function openCurrentAt(sourceId: string, quote: string | null, marker?: number): Promise<void> {
  let at: { start: number; end: number } | null = null;
  if (quote?.trim()) {
    try {
      const content = await queryClient.fetchQuery({
        queryKey: keys.sourceContent(sourceId),
        staleTime: 5 * 60_000,
        queryFn: () => api.get<{ markdown: string }>(`/sources/${sourceId}/content`),
      });
      const i = content.markdown.indexOf(quote);
      if (i >= 0) at = { start: i, end: i + quote.length };
    } catch {
      /* the viewer shows its own error */
    }
  }
  useUi.getState().openViewer({ sourceId, ...(at ?? {}), ...(marker != null && { marker }) });
}
