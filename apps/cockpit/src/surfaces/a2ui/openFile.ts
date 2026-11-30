/**
 * ------------------------------------------------------------------
 *  Title    |  Open an A2UI file into a thread
 *  Ref      |  roadmap XP7 · spec DI3 §1.3
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Let a person take a file of A2UI messages (`.json` or
 *           |  `.jsonl`) and put what it draws into the thread they
 *           |  are reading: from the palette ("Open an A2UI file") or
 *           |  by dropping it on the thread.
 *  How      |  The file is read here as text (never run, never
 *           |  uploaded anywhere but Core's own route), and Core reads
 *           |  it, checks it and adds the surface to the thread. A
 *           |  file that is not A2UI is told so in a toast that says
 *           |  what is wrong; a file that is too large is refused
 *           |  before it is read. The thread then shows it with its
 *           |  provenance: "From a file you opened".
 *  Note     |  A drop on the message box still attaches the file as it
 *           |  always did; a drop on the thread above it opens an A2UI
 *           |  file. Nothing is added to the thread by a script.
 * ------------------------------------------------------------------
 */

import { A2UI_IN_LIMITS } from '@nvx/contracts/surface-a2ui-limits';
import { keys } from '../../lib/data';
import { queryClient } from '../../lib/query';
import { notify } from '../../state/notify';
import { openA2uiFile } from './api';

/** The thread on screen, from the address (`/t/<id>`), or null. */
export function threadOnScreen(pathname: string = location.pathname): string | null {
  const m = /^\/t\/([^/?#]+)/.exec(pathname);
  return m?.[1] ? decodeURIComponent(m[1]) : null;
}

const isCandidate = (f: File) => /\.(json|jsonl)$/i.test(f.name) || f.type === 'application/json';

const say = (title: string, body: string, level: 'info' | 'success' | 'error' = 'info') =>
  notify({ level, title, body });

/** A file's text. `File.text()` where the browser has it; a FileReader where it does not. */
const readText = (f: File): Promise<string> =>
  typeof f.text === 'function'
    ? f.text()
    : new Promise((resolve, reject) => {
        const r = new FileReader();
        r.onload = () => resolve(String(r.result ?? ''));
        r.onerror = () => reject(r.error);
        r.readAsText(f);
      });

/** Read one file and put its surfaces in the thread. Resolves true when something was added. */
export async function openA2uiInThread(threadId: string, file: File): Promise<boolean> {
  if (file.size > A2UI_IN_LIMITS.bytes) {
    say(
      'That file is too large',
      'NVX Ancile reads A2UI files up to 1 MB. Cut it down or split it.',
      'error',
    );
    return false;
  }
  try {
    const text = await readText(file);
    const r = await openA2uiFile(threadId, file.name, text);
    await queryClient.invalidateQueries({ queryKey: keys.thread(threadId) });
    say(
      r.surfaces.length === 1 ? 'Opened in this thread' : `Opened ${r.surfaces.length} in this thread`,
      'From a file you opened. It is outside content: nothing in it can act on its own.',
      'success',
    );
    return true;
  } catch (err) {
    const e = err as { title?: string; hint?: string };
    say(
      e.title ?? 'Could not open that file',
      e.hint ?? 'Check that it is A2UI 1.0 messages and try again.',
      'error',
    );
    return false;
  }
}

/** The palette's "Open an A2UI file": a file picker, then the same as a drop. */
export function openA2uiFromPicker(threadId: string | null = threadOnScreen()): boolean {
  if (!threadId) {
    say('Open a thread first', 'An A2UI file is opened into the thread you are reading.');
    return true;
  }
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.json,.jsonl,application/json';
  input.onchange = () => {
    const f = input.files?.[0];
    if (f) void openA2uiInThread(threadId, f);
  };
  input.click();
  return true;
}

/**
 * Files dropped on the thread. Only `.json` and `.jsonl` are taken (anything else is left for the message box, which
 * attaches it). Returns true when the drop was ours, so the caller can stop it reaching the browser.
 */
export function openA2uiFromDrop(threadId: string, files: File[]): boolean {
  const mine = files.filter(isCandidate);
  if (!mine.length) return false;
  // One file at a time, in order: each is its own message in the thread.
  void mine.slice(0, 3).reduce(async (prev, f) => {
    await prev;
    await openA2uiInThread(threadId, f);
  }, Promise.resolve());
  return true;
}
