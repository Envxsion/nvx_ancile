/**
 * ------------------------------------------------------------------
 *  Title    |  What a run changed, read from the shadow store
 *  Ref      |  spec LB5 (item 8) · lab/snapshot.ts
 *           |  (diffSnapshot, which this replaces)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The lab's "What changed" and the task state's record of
 *           |  the files a run changed, both read against the run's
 *           |  baseline checkpoint instead of a copy of the folder.
 *  How      |  `labDiff` is the files that differ between the baseline
 *           |  and the folder now, with a patch for text. `labChanges`
 *           |  is the same list as hashes (the task state's own hash of the bytes).
 *  Note     |  Files the store never holds (protected, excluded, over
 *           |  25 MB) are not in either list.
 * ------------------------------------------------------------------
 */

import { open, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createTwoFilesPatch } from 'diff';
import type { FileDiff } from '../lab/engine-client';
import type { LabFileChange } from '../taskstate/files';
import { hashContent } from '../taskstate/recorder';
import type { UndoService } from './service';
import type { RawChange } from './store';

const HASH_MAX = 16 * 1024 * 1024;

export async function labDiff(svc: UndoService, runId: string, folder: string): Promise<FileDiff[] | null> {
  const d = await svc.diffAgainstBase(runId, folder).catch(() => null);
  if (!d) return null;
  const out: FileDiff[] = [];
  for (const c of d.changes.sort((a, b) => (a.path < b.path ? -1 : 1))) {
    const status = !c.from ? 'added' : !c.to ? 'deleted' : 'modified';
    const a = c.from ? await d.store.blobText(c.from.sha) : '';
    const b = c.to ? await d.store.blobText(c.to.sha) : '';
    if (a === null || b === null) {
      out.push({ file: c.path, status, additions: 0, deletions: 0, patch: '(binary or large file)' });
      continue;
    }
    const patch = createTwoFilesPatch(`a/${c.path}`, `b/${c.path}`, a, b, '', '', { context: 3 });
    const lines = patch.split('\n');
    out.push({
      file: c.path,
      status,
      patch,
      additions: lines.filter((l) => l.startsWith('+') && !l.startsWith('+++')).length,
      deletions: lines.filter((l) => l.startsWith('-') && !l.startsWith('---')).length,
    });
  }
  return out;
}

async function hashFileAt(abs: string): Promise<string | null> {
  try {
    const s = await stat(abs);
    if (!s.isFile() || s.size > HASH_MAX) return null;
    const fh = await open(abs, 'r');
    try {
      return hashContent(new Uint8Array(await fh.readFile()));
    } finally {
      await fh.close();
    }
  } catch {
    return null;
  }
}

/** The files a run changed, with the hash of the bytes before and after (the task state's record). */
export async function labChanges(svc: UndoService, runId: string, folder: string): Promise<LabFileChange[]> {
  const d = await svc.diffAgainstBase(runId, folder).catch(() => null);
  if (!d) return [];
  const before = new Map<string, string | null>();
  const wanted: RawChange[] = d.changes.slice(0, 500);
  await d.store.blobs(
    wanted.flatMap((c) => (c.from ? [c.from.sha] : [])),
    async (sha, data) => {
      before.set(sha, data.length > HASH_MAX ? null : hashContent(new Uint8Array(data)));
    },
  );
  const out: LabFileChange[] = [];
  for (const c of wanted.sort((a, b) => (a.path < b.path ? -1 : 1))) {
    out.push({
      path: c.path,
      before: c.from ? (before.get(c.from.sha) ?? null) : null,
      after: c.to ? await hashFileAt(join(folder, ...c.path.split('/'))) : null,
    });
  }
  return out;
}
