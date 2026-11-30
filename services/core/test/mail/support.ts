/**
 * ------------------------------------------------------------------
 *  Title    |  Agent mail tests: a small world to send and read in
 *  Ref      |  AM1 · services/core/src/mail
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Threads, notebooks, a clock the test moves, the last
 *           |  time the person wrote and which threads keep their data
 *           |  here, so each test says only what it is about.
 *  How      |  `world()` builds a MailService over the in-memory store.
 *           |  Research holds Drift report and Writing; Archive holds
 *           |  Old notes; Vault is a private notebook.
 * ------------------------------------------------------------------
 */

import type { ThreadMailChanged } from '@nvx/contracts';
import { MailService, type MailThread, type MailThreads } from '../../src/mail/service';
import { MemoryMailStore } from '../../src/mail/store';

export const WS = 'wsp_1';

export const THREADS = {
  drift: 'thr_DRIFT00000000000000000001',
  writing: 'thr_WRITING0000000000000000001',
  old: 'thr_OLDNOTES0000000000000000001',
  vault: 'thr_VAULT000000000000000000001',
  loose: 'thr_LOOSE0000000000000000000001',
  engine: 'thr_ENGINE000000000000000000001',
  twin: 'thr_TWIN0000000000000000000001',
} as const;

export const NOTEBOOKS = { research: 'nbk_RESEARCH', archive: 'nbk_ARCHIVE', vault: 'nbk_VAULT' } as const;

const make = (id: string, title: string, notebook: string | null, settings = {}): MailThread => ({
  id,
  title,
  notebook_id: notebook,
  workspace_id: WS,
  settings,
});

export class FakeThreads implements MailThreads {
  readonly rows = new Map<string, MailThread>(
    [
      make(THREADS.drift, 'Drift report', NOTEBOOKS.research),
      make(THREADS.writing, 'Writing', NOTEBOOKS.research),
      make(THREADS.old, 'Old notes', NOTEBOOKS.archive),
      make(THREADS.vault, 'Vault thread', NOTEBOOKS.vault),
      make(THREADS.loose, 'Loose thread', null),
      make(THREADS.engine, 'Claude Code work', NOTEBOOKS.research, { claude_code: { session_id: 's' } }),
    ].map((t) => [t.id, t]),
  );

  async get(id: string) {
    return this.rows.get(id);
  }

  async byTitle(workspaceId: string, notebookId: string | null, title: string) {
    return [...this.rows.values()].filter(
      (t) =>
        t.workspace_id === workspaceId &&
        (t.notebook_id ?? null) === notebookId &&
        t.title.toLowerCase() === title.toLowerCase(),
    );
  }
}

export function world(over: { workspaceId?: string } = {}) {
  const store = new MemoryMailStore();
  const threads = new FakeThreads();
  const changed: ThreadMailChanged[] = [];
  const tainted: { runId: string | null; threadId?: string | null; source: string; action: string }[] = [];
  const clock = { now: new Date('2026-11-27T10:00:00.000Z') };
  /** When the person last wrote in each thread. */
  const person = new Map<string, Date>();
  /** Threads whose scope keeps their data here; `throws` makes the lookup fail (any doubt is private). */
  const keeps = new Set<string>([THREADS.vault]);
  let lookupFails = false;
  const titles: Record<string, string> = {
    [NOTEBOOKS.research]: 'Research',
    [NOTEBOOKS.archive]: 'Archive',
    [NOTEBOOKS.vault]: 'Vault',
  };
  const mail = new MailService({
    store,
    workspaceId: over.workspaceId ?? WS,
    threads,
    notebookTitle: async (id) => titles[id] ?? null,
    keepsLocal: async (s) => {
      if (lookupFails) throw new Error('the scope could not be read');
      return keeps.has(s.threadId);
    },
    personAt: async (ids) => {
      const at = ids.map((i) => person.get(i)).filter((d): d is Date => !!d);
      return at.length ? new Date(Math.max(...at.map((d) => d.getTime()))) : null;
    },
    taint: {
      note: async (ref, source, action) => {
        tainted.push({ ...ref, source, action });
      },
    },
    changed: async (c) => {
      changed.push(c);
    },
    now: () => clock.now,
    at: (iso) => iso.slice(11, 16),
  });
  let n = 0;
  /** Send as a thread, with a fresh tool-call key unless one is given. */
  const send = (
    from: string,
    to: string,
    text: string,
    o: { key?: string; ref?: string; runId?: string } = {},
  ) =>
    mail.send(
      { threadId: from, notebookId: threads.rows.get(from)?.notebook_id ?? null },
      { to, text, ...(o.ref && { ref: o.ref }) },
      { key: o.key ?? `key_${++n}`, runId: o.runId ?? 'run_send' },
    );
  const tick = (ms: number) => {
    clock.now = new Date(clock.now.getTime() + ms);
  };
  return {
    store,
    threads,
    mail,
    changed,
    tainted,
    clock,
    person,
    keeps,
    titles,
    send,
    tick,
    breakScopes: () => {
      lookupFails = true;
    },
  };
}
