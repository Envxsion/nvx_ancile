/**
 * ------------------------------------------------------------------
 *  Title    |  Editing, moving and removing one memory entry
 *  Ref      |  ROADMAP 0.2.0 M6 · docs/memory.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A person changes one entry by hand and nothing else
 *           |  moves: the entry keeps the key everything points at, a
 *           |  clash with NVX Ancile shows both wordings, a move is one
 *           |  commit, and an entry from a private notebook is not shared
 *           |  more widely without a yes.
 *  How      |  Real files in a temporary git repository, the real service
 *           |  and index, no model. Each test names what would break.
 * ------------------------------------------------------------------
 */

import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { EntryRef, MemoryConflictContext, MemoryEntryView, MemoryProposal } from '@nvx/contracts';
import { afterAll, describe, expect, it } from 'vitest';
import { normaliseEntryText, verifyWrite } from '../../src/memory/entries';
import { entries, parseMemory } from '../../src/memory/format';
import { MemoryIndex } from '../../src/memory/index';
import { MemoryProposalStore } from '../../src/memory/proposals';
import { GitMemoryProvider } from '../../src/memory/repo';
import { DEFAULT_MEMORY_CONFIG, MemoryService, type NotebookInfo } from '../../src/memory/service';
import { MemorySettings } from '../../src/settings';
import { MEMORY_TEMPLATE } from '../support/harness';

const git = promisify(execFile);
const AUTO = { name: 'NVX Ancile', email: 'memory@ancile.local' };
const YOU = { name: 'You', email: 'you@ancile.local' };
const NOW = new Date('2026-10-22T10:00:00.000Z');

const dirs: string[] = [];
afterAll(async () => {
  for (const d of dirs) await rm(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

type Books = (NotebookInfo & { private: boolean })[];

async function rig(books?: Books) {
  const dir = await mkdtemp(join(tmpdir(), 'ancile-mem-entries-'));
  dirs.push(dir);
  const provider = new GitMemoryProvider({
    root: join(dir, 'memory'),
    author: AUTO,
    template: MEMORY_TEMPLATE,
  });
  const index = new MemoryIndex(provider);
  const proposals = new MemoryProposalStore();
  const events: { type: string }[] = [];
  const service = new MemoryService({
    provider,
    index,
    proposals,
    config: DEFAULT_MEMORY_CONFIG,
    user: YOU,
    settings: new MemorySettings(),
    bus: { publish: async (e: { type: string }) => void events.push(e) } as never,
    now: () => NOW,
    idleMs: 0,
    ...(books && { notebooks: async () => books }),
  });
  await service.start();
  const root = provider.root;
  const text = (path: string) => readFile(join(root, path), 'utf8');
  /** Put a file in memory as a person would: committed, and indexed. */
  const seed = async (path: string, content: string) => {
    const cur = await provider.read(path).catch(() => null);
    await provider.write({
      path,
      content,
      baseVersion: cur?.version ?? null,
      message: `seed ${path}`,
      author: YOU,
    });
    await index.refresh(path);
  };
  /** The entry with these words, as the Cockpit would hold it, with what a call needs to name it. */
  const entry = async (path: string, words: string) => {
    const f = await service.file(path);
    const e = f.entries.find((x) => x.text.startsWith(words)) as MemoryEntryView;
    expect(e, `no entry starting "${words}" in ${path}`).toBeTruthy();
    const ref: EntryRef & { base_sha: string | null; text_was: string } = {
      path,
      key: e.key,
      occurrence: e.occurrence,
      base_sha: f.version,
      text_was: e.text,
    };
    return { e, ref };
  };
  const head = () => provider.head();
  const clean = async () => (await git('git', ['status', '--porcelain'], { cwd: root })).stdout.trim();
  return { dir, root, provider, index, proposals, service, events, text, seed, entry, head, clean };
}
type Rig = Awaited<ReturnType<typeof rig>>;

const USER = [
  '# About me',
  '',
  '## Preferences',
  '',
  '- Prefers tabs over spaces.',
  '- Reads Portuguese novels on trains.',
  '',
  '## Code',
  '',
  '- Uses British spelling in prose. <!-- m:a1b2c3d4 conf:0.9 src:msg_1 at:2026-10-01 st:confirmed -->',
].join('\n');

const code = (e: unknown) => (e as { code?: string }).code;
const context = (e: unknown) => (e as { context?: Record<string, unknown> }).context ?? {};

describe('what a person may write', () => {
  it('refuses what cannot be kept as written, and keeps what can', () => {
    for (const bad of ['', '   \n \n', 'x'.repeat(2001), 'a <!-- b', 'a --> b', '~~struck out~~']) {
      expect(() => normaliseEntryText(bad), JSON.stringify(bad.slice(0, 20))).toThrow(
        expect.objectContaining({ code: 'memory.invalid_entry' }),
      );
    }
    expect(normaliseEntryText('x'.repeat(2000))).toHaveLength(2000);
    // A pasted bullet, stray indentation and blank lines are tidied, not refused.
    expect(normaliseEntryText('- First line.\n\n   second line.\n')).toBe('First line.\nsecond line.');
  });

  it('reads a write back and refuses it unless exactly the intended entry changed', () => {
    const before = parseMemory('# T\n\n- One.\n- Two.\n');
    // Honest: one entry rewritten.
    const good = '# T\n\n- One, again. <!-- m:k1 -->\n- Two.\n';
    expect(() =>
      verifyWrite(before, good, { kind: 'rewrite', index: 2, key: 'k1', text: 'One, again.' }),
    ).not.toThrow();
    // The same write also changed another line.
    const greedy = '# T\n\n- One, again. <!-- m:k1 -->\n- Two changed.\n';
    expect(() =>
      verifyWrite(before, greedy, { kind: 'rewrite', index: 2, key: 'k1', text: 'One, again.' }),
    ).toThrow(expect.objectContaining({ code: 'memory.invalid_entry' }));
    // A removal that took a neighbour with it.
    expect(() => verifyWrite(before, '# T\n\n', { kind: 'remove', index: 2 })).toThrow(
      expect.objectContaining({ code: 'memory.invalid_entry' }),
    );
    // An addition that is not the entry asked for.
    expect(() =>
      verifyWrite(before, '# T\n\n- One.\n- Two.\n- Else. <!-- m:k2 -->\n', {
        kind: 'add',
        key: 'k2',
        text: 'Not this.',
      }),
    ).toThrow(expect.objectContaining({ code: 'memory.invalid_entry' }));
  });
});

describe('editing one entry', () => {
  it('keeps the key everything points at, so a past answer and a waiting suggestion still find it', async () => {
    const r = await rig();
    await r.seed('USER.md', USER);
    const { e, ref } = await r.entry('USER.md', 'Prefers tabs');
    expect(e.key).toMatch(/^h:/); // no trailer yet: the key is derived from the words
    const waiting = await r.proposals.create({
      kind: 'preference',
      target_path: 'USER.md',
      op: 'update',
      section: 'Preferences',
      text: 'Prefers tabs in Go.',
      target_key: e.key,
      target_text: e.text,
      rationale: 'x',
      confidence: 0.9,
      provenance: 'user_message',
      evidence: [],
      status: 'proposed',
    });

    const out = await r.service.editEntry({ ...ref, text: 'Prefers tabs over spaces, except in Python.' });
    expect(out).toMatchObject({ changed: true, merged: false, path: 'USER.md', key: e.key });

    const file = await r.service.file('USER.md');
    const edited = file.entries.find((x) => x.text.startsWith('Prefers tabs over spaces, except'));
    // The words changed, the key did not: an h: key derived from the old words would be orphaned.
    expect(edited).toMatchObject({ key: e.key, by_you: true });
    expect(await r.text('USER.md')).toContain(`m:${e.key}`);
    // A past answer's Used: line finds it by the key it recorded, and says it was edited since.
    expect(r.service.entryUsed('USER.md', e.key, '2026-10-22T09:00:00.000Z')).toMatchObject({
      text: 'Prefers tabs over spaces, except in Python.',
      state: 'edited',
    });
    expect(r.service.entryUsed('USER.md', e.key, '2026-10-22T11:00:00.000Z')?.state).toBe('present');
    // The suggestion that would have changed the old wording is out of date, so it is withdrawn.
    expect((await r.proposals.get(waiting.id))?.status).toBe('rejected');
    // History: the person, one commit, the trailers a reader needs.
    const [last] = await r.service.history('USER.md', 1);
    expect(last).toMatchObject({ op: 'edit', automatic: false, author: 'You' });
    expect(last?.summary).toMatch(/^memory\(user\): edit entry: prefers tabs over spaces, except in Python/);
    expect(last?.body).toContain(`Ancile-Entry: ${e.key}`);
    expect(r.events.map((x) => x.type)).toContain('memory.entry.edited');
    expect(await r.clean()).toBe('');
  }, 60_000);

  it('rewrites only that entry: other bytes, line endings, a missing last newline and unknown trailer fields stay', async () => {
    const r = await rig();
    const crlf = USER.replace(/\n/g, '\r\n'); // no newline after the last line
    await r.seed('USER.md', crlf);
    const before = await r.text('USER.md');
    const { ref } = await r.entry('USER.md', 'Uses British spelling');
    await r.service.editEntry({ ...ref, text: 'Uses British spelling everywhere, code included.' });
    const after = await r.text('USER.md');
    const a = after.split('\r\n');
    const b = before.split('\r\n');
    expect(a).toHaveLength(b.length);
    expect(a.slice(0, -1)).toEqual(b.slice(0, -1)); // every other line is byte for byte the same
    expect(after.endsWith('\n')).toBe(false); // no final newline stays none
    expect(after.replace(/\r\n/g, '')).not.toContain('\n'); // and no line ending of the wrong kind
    expect(a.at(-1)).toMatch(
      /^- Uses British spelling everywhere, code included\. <!-- m:a1b2c3d4 conf:0\.9 src:msg_1 at:2026-10-22 by:you ed:2026-10-22T10:00:00\.000Z st:confirmed sl:you -->$/,
    );
  }, 60_000);

  it('refuses empty, over-long and marker-bearing text without writing anything', async () => {
    const r = await rig();
    await r.seed('USER.md', USER);
    const { ref } = await r.entry('USER.md', 'Prefers tabs');
    const head = await r.head();
    for (const text of ['  ', 'x'.repeat(2001), 'sneaky <!-- m:other -->']) {
      await expect(r.service.editEntry({ ...ref, text })).rejects.toMatchObject({
        code: 'memory.invalid_entry',
      });
    }
    expect(await r.head()).toBe(head);
    expect(await r.clean()).toBe('');
  }, 60_000);

  it('shows both wordings when a keyed entry was changed in the file after the person looked', async () => {
    const r = await rig();
    await r.seed('USER.md', USER);
    const { ref } = await r.entry('USER.md', 'Uses British');
    // Someone edits the file in another program, without committing.
    await writeFile(
      join(r.root, 'USER.md'),
      (await r.text('USER.md')).replace(
        'Uses British spelling in prose.',
        'Uses American spelling in prose.',
      ),
    );
    const err = await r.service
      .editEntry({ ...ref, text: 'Uses British spelling in code too.' })
      .catch((e) => e);
    expect(code(err)).toBe('memory.conflict');
    const ctx = context(err) as unknown as MemoryConflictContext;
    expect(ctx.entry).toMatchObject({
      op: 'edit',
      was: 'Uses British spelling in prose.',
      now: 'Uses American spelling in prose.',
      yours: 'Uses British spelling in code too.',
    });
    expect(await r.text('USER.md')).toContain('Uses American spelling'); // nothing of the person's was written over it
    // Choosing again, from what the file says now, goes through.
    const again = await r.service.editEntry({
      ...ref,
      text_was: 'Uses American spelling in prose.',
      text: 'Uses British spelling in code too.',
    });
    expect(again.changed).toBe(true);
  }, 60_000);

  it('says the entry is gone when a line with no key was reworded in the file (its key was its words)', async () => {
    const r = await rig();
    await r.seed('USER.md', USER);
    const { ref } = await r.entry('USER.md', 'Prefers tabs');
    await writeFile(
      join(r.root, 'USER.md'),
      (await r.text('USER.md')).replace('Prefers tabs over spaces.', 'Prefers spaces.'),
    );
    const head = await r.head();
    const err = await r.service.editEntry({ ...ref, text: 'Prefers tabs in Go.' }).catch((e) => e);
    expect(code(err)).toBe('memory.entry_not_found'); // the Cockpit reloads and keeps the draft
    expect(await r.head()).toBe(head);
    expect(await r.text('USER.md')).toContain('Prefers spaces.');
  }, 60_000);

  it('applies when the file changed somewhere else, and merges changes to different lines of one entry', async () => {
    const r = await rig();
    await r.seed('USER.md', USER);
    const first = await r.entry('USER.md', 'Prefers tabs');
    const second = await r.entry('USER.md', 'Reads Portuguese');
    // The file moves on (another entry is edited) after the person opened the first one.
    await r.service.editEntry({ ...second.ref, text: 'Reads Portuguese poetry on trains.' });
    const out = await r.service.editEntry({ ...first.ref, text: 'Prefers tabs in Go.' });
    expect(out).toMatchObject({ changed: true, merged: false });
    const f = await r.service.file('USER.md');
    expect(f.entries.map((e) => e.text)).toEqual(
      expect.arrayContaining(['Prefers tabs in Go.', 'Reads Portuguese poetry on trains.']),
    );

    // One entry of three lines: the file's third line changed meanwhile, the person changes the first.
    await r.seed(
      'FAILURES/rules.md',
      '# Rules\n\n## Lessons\n\n- Line one of the rule.\n  line two of the rule.\n  line three of the rule. <!-- m:ml000001 at:2026-10-01 -->\n',
    );
    const multi = await r.entry('FAILURES/rules.md', 'Line one');
    await writeFile(
      join(r.root, 'FAILURES/rules.md'),
      (await r.text('FAILURES/rules.md')).replace('line three of the rule.', 'line three, amended.'),
    );
    const merged = await r.service.editEntry({
      ...multi.ref,
      text: 'Line one, rewritten.\nline two of the rule.\nline three of the rule.',
    });
    expect(merged.merged).toBe(true);
    expect((await r.service.file('FAILURES/rules.md')).entries[0]?.text).toBe(
      'Line one, rewritten.\nline two of the rule.\nline three, amended.',
    );
  }, 90_000);

  it('tells two lines with the same key apart, and gives the one it touches a key of its own', async () => {
    const r = await rig();
    await r.seed('USER.md', '# About me\n\n## Preferences\n\n- Same words.\n- Same words.\n- Another.\n');
    const f = await r.service.file('USER.md');
    const twins = f.entries.filter((e) => e.text === 'Same words.');
    expect(twins.map((e) => e.occurrence)).toEqual([0, 1]);
    expect(twins[0]?.key).toBe(twins[1]?.key);

    const out = await r.service.editEntry({
      path: 'USER.md',
      key: twins[1]?.key as string,
      occurrence: 1,
      base_sha: f.version,
      text_was: 'Same words.',
      text: 'Same words, but different.',
    });
    expect(out.key).not.toBe(twins[0]?.key);
    const raw = await r.text('USER.md');
    expect(raw.split('\n').filter((l) => l === '- Same words.')).toHaveLength(1); // the first twin is untouched
    expect(raw).toMatch(/- Same words, but different\. <!-- m:\w{8} /);
    const [c] = await r.service.history('USER.md', 1);
    expect(c?.body).toContain(`Key: ${twins[1]?.key} -> ${out.key}`);
    expect((await r.service.file('USER.md')).entries.map((e) => e.occurrence)).toEqual([0, 0, 0]);
  }, 60_000);

  it('refuses an earlier belief, a guide file, a missing entry and a copy of another entry', async () => {
    const r = await rig();
    await r.seed(
      'USER.md',
      '# About me\n\n## Preferences\n\n- Likes tea.\n- Likes coffee.\n\n## Superseded\n\n- ~~Likes cocoa.~~ <!-- m:old00001 superseded_by:x at:2026-09-01 -->\n',
    );
    const f = await r.service.file('USER.md');
    const base = { base_sha: f.version, occurrence: 0 };
    await expect(
      r.service.editEntry({
        ...base,
        path: 'USER.md',
        key: 'old00001',
        text_was: 'Likes cocoa.',
        text: 'Likes mocha.',
      }),
    ).rejects.toMatchObject({ code: 'memory.superseded_entry' });
    await expect(
      r.service.editEntry({ ...base, path: 'PROJECTS/README.md', key: 'k', text_was: 'x', text: 'y' }),
    ).rejects.toMatchObject({ code: 'memory.protected' });
    await expect(
      r.service.editEntry({ ...base, path: 'USER.md', key: 'nope', text_was: 'x', text: 'y' }),
    ).rejects.toMatchObject({ code: 'memory.entry_not_found', status: 404 });
    const tea = await r.entry('USER.md', 'Likes tea');
    await expect(r.service.editEntry({ ...tea.ref, text: 'Likes coffee.' })).rejects.toMatchObject({
      code: 'memory.entry_exists',
    });
  }, 60_000);
});

describe('removing one entry', () => {
  it('takes out that entry alone, undoes as one commit, and the next pack leaves it out', async () => {
    const r = await rig();
    await r.seed('USER.md', USER);
    const { e, ref } = await r.entry('USER.md', 'Reads Portuguese');
    const before = await r.text('USER.md');
    const waiting = await r.proposals.create({
      kind: 'preference',
      target_path: 'USER.md',
      op: 'update',
      section: 'Preferences',
      text: 'Reads Portuguese poems.',
      target_key: e.key,
      target_text: e.text,
      rationale: 'x',
      confidence: 0.9,
      provenance: 'user_message',
      evidence: [],
      status: 'proposed',
    });
    expect(
      (await r.service.pack({ notebookId: null, modelId: 'm', contextWindow: 32_000, query: '' })).text,
    ).toContain('Reads Portuguese novels');

    const out = await r.service.removeEntry(ref);
    expect(out.changed).toBe(true);
    expect(await r.text('USER.md')).toBe(before.replace('- Reads Portuguese novels on trains.\n', ''));
    expect((await r.proposals.get(waiting.id))?.status).toBe('rejected');
    expect(
      (await r.service.pack({ notebookId: null, modelId: 'm', contextWindow: 32_000, query: '' })).text,
    ).not.toContain('Reads Portuguese novels');
    // A past answer that used it says so, without its words.
    expect(r.service.entryUsed('USER.md', e.key)).toMatchObject({ state: 'removed', text: '' });
    const [c] = await r.service.history('USER.md', 1);
    expect(c).toMatchObject({ op: 'delete', automatic: false });

    await r.service.revert(out.version);
    expect(await r.text('USER.md')).toBe(before);
    expect(await r.clean()).toBe('');
  }, 60_000);

  it('asks first when the entry changed after the person looked', async () => {
    const r = await rig();
    await r.seed('USER.md', USER);
    const { ref } = await r.entry('USER.md', 'Prefers tabs');
    await r.service.editEntry({ ...ref, text: 'Prefers tabs in Go.' }); // someone else's change lands
    const err = await r.service.removeEntry(ref).catch((e) => e); // the person still holds the old wording
    expect(code(err)).toBe('memory.conflict');
    expect((context(err) as unknown as MemoryConflictContext).entry).toMatchObject({
      op: 'delete',
      now: 'Prefers tabs in Go.',
    });
    expect(await r.text('USER.md')).toContain('Prefers tabs in Go.');
    // "Remove anyway" is the same call from what the file says now.
    const out = await r.service.removeEntry({ ...ref, text_was: 'Prefers tabs in Go.' });
    expect(out.changed).toBe(true);
  }, 60_000);

  it('can remove an earlier belief, and leaves the entry that replaced it alone', async () => {
    const r = await rig();
    await r.seed(
      'USER.md',
      '# About me\n\n## Preferences\n\n- Likes tea. <!-- m:new00001 at:2026-10-02 -->\n\n## Superseded\n\n- ~~Likes cocoa.~~ <!-- m:old00001 superseded_by:new00001 at:2026-09-01 -->\n',
    );
    const f = await r.service.file('USER.md');
    await r.service.removeEntry({
      path: 'USER.md',
      key: 'old00001',
      occurrence: 0,
      base_sha: f.version,
      text_was: 'Likes cocoa.',
    });
    expect((await r.service.file('USER.md')).entries.map((e) => e.key)).toEqual(['new00001']);
    // The other way round: removing the live entry leaves the earlier belief, pointing at a key that is gone.
    await r.seed(
      'USER.md',
      '# About me\n\n## Preferences\n\n- Likes tea. <!-- m:new00001 at:2026-10-02 -->\n\n## Superseded\n\n- ~~Likes cocoa.~~ <!-- m:old00001 superseded_by:new00001 at:2026-09-01 -->\n',
    );
    const g = await r.service.file('USER.md');
    await r.service.removeEntry({
      path: 'USER.md',
      key: 'new00001',
      occurrence: 0,
      base_sha: g.version,
      text_was: 'Likes tea.',
    });
    expect((await r.service.file('USER.md')).entries[0]).toMatchObject({
      key: 'old00001',
      superseded_by: 'new00001',
      superseded: true,
    });
  }, 60_000);
});

describe('moving one entry', () => {
  const NB: Books = [
    { id: 'nb_grant', slug: 'grant', title: 'Grant draft', private: true },
    { id: 'nb_blog', slug: 'blog', title: 'Blog', private: false },
  ];
  const GRANT = '# Grant draft\n\n## Decisions\n\n- Budget is capped at ten thousand.\n';
  const BLOG = '# Blog\n\n## Decisions\n\n- Posts go out on Tuesdays.\n';

  async function two(books: Books = NB) {
    const r = await rig(books);
    await r.seed('USER.md', USER);
    await r.seed('PROJECTS/grant.md', GRANT);
    await r.seed('PROJECTS/blog.md', BLOG);
    return r;
  }

  it('is one commit that touches both files, keeps the key, and Undo puts both back together', async () => {
    const r = await two();
    const { e, ref } = await r.entry('USER.md', 'Prefers tabs');
    const [userBefore, blogBefore] = [await r.text('USER.md'), await r.text('PROJECTS/blog.md')];
    const commits = (await r.provider.log([], 500)).length;

    const out = await r.service.moveEntry({ ...ref, to_path: 'PROJECTS/blog.md' });
    expect(out).toMatchObject({ from_path: 'USER.md', path: 'PROJECTS/blog.md', key: e.key, changed: true });

    const log = await r.provider.log([], 500);
    expect(log.length).toBe(commits + 1); // not two: a half-finished move is never a commit
    expect((await r.provider.filesOf(out.version)).sort()).toEqual(['PROJECTS/blog.md', 'USER.md']);
    expect(await r.text('USER.md')).not.toContain('Prefers tabs');
    expect(
      (await r.service.file('PROJECTS/blog.md')).entries.find((x) => x.text.startsWith('Prefers tabs')),
    ).toMatchObject({
      key: e.key,
      section: 'Decisions',
    });
    // History shows it on either file, as a move.
    for (const path of ['USER.md', 'PROJECTS/blog.md']) {
      const [c] = await r.service.history(path, 1);
      expect(c).toMatchObject({
        op: 'move',
        moved: { from: 'USER.md', to: 'PROJECTS/blog.md' },
        automatic: false,
      });
    }
    // A past answer's Used: line follows the entry to its new file.
    expect(r.service.entryUsed('USER.md', e.key)).toMatchObject({
      path: 'PROJECTS/blog.md',
      state: 'present',
    });

    await r.service.revert(out.version);
    expect(await r.text('USER.md')).toBe(userBefore);
    expect(await r.text('PROJECTS/blog.md')).toBe(blogBefore);
    expect((await r.provider.log([], 500)).length).toBe(commits + 2); // the move, and one revert
    expect(await r.clean()).toBe('');
  }, 90_000);

  it('leaves both files as they were when git refuses, and refuses to half-undo after a later edit', async () => {
    const r = await two();
    const { ref } = await r.entry('USER.md', 'Prefers tabs');
    const [userBefore, blogBefore] = [await r.text('USER.md'), await r.text('PROJECTS/blog.md')];
    const lock = join(r.root, '.git', 'index.lock');
    await writeFile(lock, ''); // another program holds git's lock
    await expect(r.service.moveEntry({ ...ref, to_path: 'PROJECTS/blog.md' })).rejects.toThrow();
    expect(await r.text('USER.md')).toBe(userBefore);
    expect(await r.text('PROJECTS/blog.md')).toBe(blogBefore);
    await rm(lock);
    expect(await r.clean()).toBe('');

    // Moved; then the moved entry is edited in its new home. Undoing the move would put it back
    // in the old file with the old words: git cannot do that cleanly, so it does nothing.
    const out = await r.service.moveEntry({ ...ref, to_path: 'PROJECTS/blog.md' });
    const moved = await r.entry('PROJECTS/blog.md', 'Prefers tabs');
    await r.service.editEntry({ ...moved.ref, text: 'Prefers tabs in Go, spaces in Python.' });
    const userNow = await r.text('USER.md');
    const blogNow = await r.text('PROJECTS/blog.md');
    await expect(r.service.revert(out.version)).rejects.toMatchObject({ code: 'memory.revert_conflict' });
    expect(await r.text('USER.md')).toBe(userNow);
    expect(await r.text('PROJECTS/blog.md')).toBe(blogNow);
    expect(await r.clean()).toBe('');
  }, 90_000);

  it('does not copy an entry the target already says, and does not let two entries share a key', async () => {
    const r = await two();
    await r.seed(
      'PROJECTS/blog.md',
      `${BLOG}- Prefers tabs over spaces.\n- Else. <!-- m:a1b2c3d4 at:2026-10-01 -->\n`,
    );
    const tabs = await r.entry('USER.md', 'Prefers tabs');
    await expect(r.service.moveEntry({ ...tabs.ref, to_path: 'PROJECTS/blog.md' })).rejects.toMatchObject({
      code: 'memory.entry_exists',
    });
    // Same key, different words: the arriving entry gets a key of its own.
    const brit = await r.entry('USER.md', 'Uses British');
    expect(brit.e.key).toBe('a1b2c3d4');
    const out = await r.service.moveEntry({ ...brit.ref, to_path: 'PROJECTS/blog.md' });
    expect(out.key).not.toBe('a1b2c3d4');
    const keys = (await r.service.file('PROJECTS/blog.md')).entries.map((e) => e.key);
    expect(new Set(keys).size).toBe(keys.length);
  }, 90_000);

  it('says what is wrong with the target: a guide, a file that is not memory, a deleted notebook, a missing file', async () => {
    const r = await two();
    await r.seed('PROJECTS/old.md', '# Old\n\n## Decisions\n\n- Kept for nobody.\n'); // no notebook has this name
    const { ref } = await r.entry('USER.md', 'Prefers tabs');
    const to = (to_path: string) => r.service.moveEntry({ ...ref, to_path }).catch((e) => e);
    expect(code(await to('PROJECTS/README.md'))).toBe('memory.protected');
    expect(code(await to('NOTES/loose.md'))).toBe('memory.file_unknown');
    expect(code(await to('PROJECTS/old.md'))).toBe('memory.notebook_gone');
    expect(code(await to('FAILURES/missing.md'))).toBe('memory.not_found');
    expect(code(await to('USER.md'))).toBe('memory.invalid_entry'); // already there
    expect(await r.clean()).toBe('');
    const files = (await r.service.files()).items;
    expect(files.find((f) => f.path === 'PROJECTS/old.md')?.notebook).toMatchObject({
      gone: true,
      private: true,
    });
    expect(files.find((f) => f.path === 'PROJECTS/blog.md')?.notebook).toMatchObject({
      gone: false,
      private: false,
      title: 'Blog',
    });
    expect(files.find((f) => f.path === 'USER.md')?.notebook).toBeNull();
  }, 90_000);

  it('asks before an entry leaves a private notebook, in code and not only in the dialog', async () => {
    const r = await two();
    const secret = await r.entry('PROJECTS/grant.md', 'Budget');
    const head = await r.head();
    const asked = await r.service.moveEntry({ ...secret.ref, to_path: 'USER.md' }).catch((e) => e);
    expect(code(asked)).toBe('memory.move_widens');
    expect(context(asked)).toMatchObject({ from: 'PROJECTS/grant.md', to: 'USER.md' });
    expect(await r.head()).toBe(head); // nothing was written
    // Another notebook's file is wider too.
    expect(
      code(await r.service.moveEntry({ ...secret.ref, to_path: 'PROJECTS/blog.md' }).catch((e) => e)),
    ).toBe('memory.move_widens');
    expect(await r.head()).toBe(head);
    // After the yes it goes.
    const out = await r.service.moveEntry({ ...secret.ref, to_path: 'USER.md', confirm_wider: true });
    expect(out.changed).toBe(true);
    expect(await r.text('PROJECTS/grant.md')).not.toContain('Budget');
    // Into a private notebook, or from one ordinary file to another, asks nothing.
    const tabs = await r.entry('USER.md', 'Prefers tabs');
    expect((await r.service.moveEntry({ ...tabs.ref, to_path: 'PROJECTS/grant.md' })).changed).toBe(true);
    const post = await r.entry('PROJECTS/blog.md', 'Posts go out');
    expect((await r.service.moveEntry({ ...post.ref, to_path: 'USER.md' })).changed).toBe(true);
  }, 120_000);

  it('counts a deleted notebook as private, and fails closed when the notebooks cannot be looked up', async () => {
    const r = await two();
    await r.seed('PROJECTS/old.md', '# Old\n\n## Decisions\n\n- Left behind.\n');
    const left = await r.entry('PROJECTS/old.md', 'Left behind');
    expect(code(await r.service.moveEntry({ ...left.ref, to_path: 'USER.md' }).catch((e) => e))).toBe(
      'memory.move_widens',
    );
    expect(
      (await r.service.moveEntry({ ...left.ref, to_path: 'USER.md', confirm_wider: true })).changed,
    ).toBe(true); // a rescue

    const broken = await rig();
    await broken.seed('PROJECTS/grant.md', GRANT);
    (broken.service as unknown as { deps: { notebooks: () => Promise<never> } }).deps.notebooks =
      async () => {
        throw new Error('database down');
      };
    const e = await broken.entry('PROJECTS/grant.md', 'Budget');
    expect(code(await broken.service.moveEntry({ ...e.ref, to_path: 'USER.md' }).catch((x) => x))).toBe(
      'memory.move_widens',
    );
  }, 120_000);

  it("files an entry moved out of the house rules as the person's own, and lets it in again", async () => {
    const r = await two();
    const rule = await r.entry('AGENTS.md', 'Say plainly');
    const out = await r.service.moveEntry({ ...rule.ref, to_path: 'USER.md' });
    expect((await r.service.file('USER.md')).entries.find((x) => x.key === out.key)).toMatchObject({
      by_you: true,
    });
    const back = await r.entry('USER.md', 'Say plainly');
    const again = await r.service.moveEntry({ ...back.ref, to_path: 'AGENTS.md' });
    expect(again.changed).toBe(true);
    expect((await r.service.file('AGENTS.md')).entries.some((x) => x.text.startsWith('Say plainly'))).toBe(
      true,
    );
  }, 90_000);

  it('asks first when the entry changed after the person looked', async () => {
    const r = await two();
    const { ref } = await r.entry('USER.md', 'Prefers tabs');
    await r.service.editEntry({ ...ref, text: 'Prefers tabs in Go.' });
    const err = await r.service.moveEntry({ ...ref, to_path: 'PROJECTS/blog.md' }).catch((e) => e);
    expect(code(err)).toBe('memory.conflict');
    expect((context(err) as unknown as MemoryConflictContext).entry).toMatchObject({
      op: 'move',
      now: 'Prefers tabs in Go.',
    });
    expect(await r.text('PROJECTS/blog.md')).toBe(BLOG);
  }, 90_000);
});

describe('NVX Ancile and a person on the same entry', () => {
  async function waitingUpdate(r: Rig, words: string, text: string) {
    const { e, ref } = await r.entry('USER.md', words);
    const p = await r.proposals.create({
      kind: 'preference',
      target_path: 'USER.md',
      op: 'update',
      section: 'Preferences',
      text,
      target_key: e.key,
      target_text: e.text,
      rationale: 'You corrected it.',
      confidence: 0.9,
      provenance: 'user_message',
      evidence: [],
      status: 'proposed',
    });
    return { e, ref, p };
  }
  const wordsIn = async (r: Rig) => entries(parseMemory(await r.text('USER.md'))).map((x) => x.text);

  it('lets one win and shows the other both wordings, whichever came first', async () => {
    for (const personFirst of [true, false]) {
      const r = await rig();
      await r.seed('USER.md', USER);
      const { ref, p } = await waitingUpdate(r, 'Prefers tabs', 'Prefers tabs, never spaces.');
      const approve = () => r.service.decide(p.id, { decision: 'approve' });
      const edit = () => r.service.editEntry({ ...ref, text: 'Prefers tabs in Go.' });
      const [a, b] = await Promise.allSettled(personFirst ? [edit(), approve()] : [approve(), edit()]);
      const settled = personFirst ? { person: a, capture: b } : { capture: a, person: b };
      const lost = [settled.person, settled.capture].filter((s) => s.status === 'rejected');
      expect(lost, `personFirst=${personFirst}`).toHaveLength(1);
      expect(code((lost[0] as PromiseRejectedResult).reason)).toBe('memory.conflict');
      const words = await wordsIn(r);
      // Exactly one wording is in the file: nothing was written over the other.
      expect(words.filter((w) => w.startsWith('Prefers tabs')).length).toBe(1);
      const winner =
        settled.person.status === 'fulfilled' ? 'Prefers tabs in Go.' : 'Prefers tabs, never spaces.';
      expect(words).toContain(winner);
      const entry = (context((lost[0] as PromiseRejectedResult).reason) as unknown as MemoryConflictContext)
        .entry;
      expect(entry?.now).toBe(winner);
      expect(entry?.yours).toBe(
        winner === 'Prefers tabs in Go.' ? 'Prefers tabs, never spaces.' : 'Prefers tabs in Go.',
      );
    }
  }, 180_000);

  it('withdraws a suggestion about words the person changed, and refuses one made from the old words', async () => {
    const r = await rig();
    await r.seed('USER.md', USER);
    const { ref, p } = await waitingUpdate(r, 'Prefers tabs', 'Prefers tabs, never spaces.');
    // A change to a different entry leaves the suggestion alone.
    const other = await r.entry('USER.md', 'Reads Portuguese');
    await r.service.editEntry({ ...other.ref, text: 'Reads Portuguese poetry.' });
    expect((await r.proposals.get(p.id))?.status).toBe('proposed');
    // The person edits the entry it is about: it would replace their words, so it is withdrawn.
    await r.service.editEntry({ ...ref, text: 'Prefers tabs in Go.' });
    expect((await r.proposals.get(p.id))?.status).toBe('rejected');

    // A suggestion made from older words (the withdrawal missed it): approving it must not undo the edit.
    const r2 = await rig();
    await r2.seed('USER.md', USER);
    const w = await waitingUpdate(r2, 'Prefers tabs', 'Prefers tabs, never spaces.');
    await r2.service.editEntry({ ...w.ref, text: 'Prefers tabs in Go.' });
    const stale = await r2.proposals.create({
      kind: 'preference',
      target_path: 'USER.md',
      op: 'update',
      section: 'Preferences',
      text: 'Prefers tabs, never spaces.',
      target_key: w.e.key,
      target_text: w.e.text, // the old words
      rationale: 'x',
      confidence: 0.9,
      provenance: 'user_message',
      evidence: [],
      status: 'proposed',
    });
    const err = await r2.service.decide(stale.id, { decision: 'approve' }).catch((e) => e);
    expect(code(err)).toBe('memory.conflict');
    expect((context(err) as unknown as MemoryConflictContext).entry).toMatchObject({
      op: 'proposal',
      now: 'Prefers tabs in Go.',
      yours: 'Prefers tabs, never spaces.',
    });
    const after = (await r2.proposals.get(stale.id)) as MemoryProposal;
    expect(after).toMatchObject({ status: 'proposed', target_text: 'Prefers tabs in Go.' }); // the card now says what it replaces
    expect(await wordsIn(r2)).toContain('Prefers tabs in Go.');
    // Keeping it again, now that it has seen the new words, replaces them.
    await r2.service.decide(stale.id, { decision: 'approve' });
    expect(await wordsIn(r2)).toContain('Prefers tabs, never spaces.');
  }, 180_000);

  it('does not quietly add what it meant to change when the entry is gone', async () => {
    const r = await rig();
    await r.seed('USER.md', USER);
    const { e } = await r.entry('USER.md', 'Prefers tabs');
    // A suggestion that slipped past the withdrawal: the entry is simply not there any more.
    const gone = await r.proposals.create({
      kind: 'preference',
      target_path: 'USER.md',
      op: 'update',
      section: 'Preferences',
      text: 'Prefers tabs, never spaces.',
      target_key: 'vanished1',
      target_text: e.text,
      rationale: 'x',
      confidence: 0.9,
      provenance: 'user_message',
      evidence: [],
      status: 'proposed',
    });
    const before = await r.text('USER.md');
    const err = await r.service.decide(gone.id, { decision: 'approve' }).catch((x) => x);
    expect(code(err)).toBe('memory.entry_not_found');
    expect(await r.text('USER.md')).toBe(before);
    // It is now an addition, so keeping it again says what it will do.
    expect(await r.proposals.get(gone.id)).toMatchObject({ op: 'add', target_key: null, status: 'proposed' });
    await r.service.decide(gone.id, { decision: 'approve' });
    expect(await wordsIn(r)).toContain('Prefers tabs, never spaces.');
  }, 120_000);

  it('only suggests a change to words the person edited, unless they say it outright', async () => {
    const r = await rig();
    await r.seed(
      'USER.md',
      '# About me\n\n## Preferences\n\n- Likes short plain English answers.\n- Likes long walks by the sea.\n',
    );
    const candidate = (text: string, extra: object = {}) => ({
      kind: 'preference' as const,
      targetPath: 'USER.md',
      section: 'Preferences',
      text,
      confidence: 0.97,
      evidence: [],
      provenance: 'user_message' as const,
      ...extra,
    });
    // An entry nobody edited is updated on the spot (the control: this is what the rule changes).
    const control = await r.service.consider(
      candidate('Likes short plain English answers with examples and diagrams.'),
    );
    expect(control).toMatchObject({ op: 'update', status: 'auto_applied' });

    const walks = await r.entry('USER.md', 'Likes long walks');
    await r.service.editEntry({ ...walks.ref, text: 'Likes long walks by the sea at dawn.' });
    const suggested = await r.service.consider(
      candidate('Likes long walks by the sea at dawn with friends and dogs.'),
    );
    expect(suggested).toMatchObject({ op: 'update', status: 'proposed' });
    expect(suggested?.rationale).toContain('your own words');
    expect(await wordsIn(r)).toContain('Likes long walks by the sea at dawn.');
    // What the person says outright is still theirs to say.
    const said = await r.service.consider(
      candidate('Likes long walks by the sea at dawn with friends and dogs.', { explicit: true }),
    );
    expect(said?.status).toBe('auto_applied');
  }, 120_000);
});
