/**
 * M6: the shapes of the three entry calls. They are strict, so a field that is not in the
 * contract is refused rather than quietly dropped, and the event the Cockpit listens for parses.
 */
import { describe, expect, it } from 'vitest';
import {
  DeleteEntryRequest,
  EditEntryRequest,
  ENTRY_MAX_CHARS,
  EntryChangeResponse,
  GlobalEvent,
  MemoryConflictContext,
  MoveEntryRequest,
} from '../src';

const ref = { path: 'USER.md', key: 'h:ab12cd34ef', base_sha: 'abc1234', text_was: 'Use tabs.' };

describe('entry requests', () => {
  it('default the occurrence to the first entry with that key', () => {
    expect(EditEntryRequest.parse({ ...ref, text: 'Use spaces.' }).occurrence).toBe(0);
    expect(DeleteEntryRequest.parse(ref).occurrence).toBe(0);
  });

  it('refuse a field the contract does not name', () => {
    expect(EditEntryRequest.safeParse({ ...ref, text: 'x', confidence: 1 }).success).toBe(false);
    expect(MoveEntryRequest.safeParse({ ...ref, to_path: 'AGENTS.md', force: true }).success).toBe(false);
    expect(DeleteEntryRequest.safeParse({ ...ref, text: 'x' }).success).toBe(false);
  });

  it('need the wording the person saw, so a clash can be told from a quiet file', () => {
    const { text_was: _, ...noWording } = ref;
    expect(DeleteEntryRequest.safeParse(noWording).success).toBe(false);
    expect(EditEntryRequest.safeParse({ ...ref, base_sha: null, text: 'x' }).success).toBe(true);
  });

  it('leave the length of the new text to Core, which refuses it by name instead of cutting it', () => {
    const long = 'x'.repeat(ENTRY_MAX_CHARS + 1);
    expect(EditEntryRequest.safeParse({ ...ref, text: long }).success).toBe(true);
    expect(ENTRY_MAX_CHARS).toBe(2000);
  });

  it('take a move to a file, a heading and the agreement to share more widely', () => {
    const m = MoveEntryRequest.parse({
      ...ref,
      to_path: 'PROJECTS/grant.md',
      section: 'Decisions',
      confirm_wider: true,
    });
    expect(m).toMatchObject({ to_path: 'PROJECTS/grant.md', confirm_wider: true, occurrence: 0 });
  });
});

describe('entry answers and events', () => {
  it('answer with the commit Undo needs', () => {
    const r = EntryChangeResponse.parse({
      version: 'f00dfeed',
      path: 'USER.md',
      key: 'h:ab12cd34ef',
      from_path: null,
      merged: false,
      changed: true,
    });
    expect(r.version).toBe('f00dfeed');
  });

  it('carry both wordings in a conflict about one entry', () => {
    const c = MemoryConflictContext.parse({
      path: 'USER.md',
      base: 'abc1234',
      current: 'def5678',
      current_content: '- Use tabs.\n',
      merged_with_markers: '',
      entry: { op: 'edit', key: 'k', occurrence: 0, was: 'a', now: 'b', yours: 'c', now_by: 'ancile' },
    });
    expect(c.entry?.now).toBe('b');
  });

  it('parse memory.entry.edited on the global stream', () => {
    const e = GlobalEvent.parse({
      seq: 1,
      at: '2026-10-22T10:00:00Z',
      type: 'memory.entry.edited',
      op: 'move',
      path: 'USER.md',
      to_path: 'PROJECTS/grant.md',
      key: 'k',
      commit_sha: 'f00dfeed',
    });
    expect(e.type).toBe('memory.entry.edited');
  });
});
