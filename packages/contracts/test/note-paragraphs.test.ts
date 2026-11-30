/**
 * NK2b: paragraphs of a note, counted the same way by Core and the Cockpit, and the ids of a note's passages.
 */
import { describe, expect, it } from 'vitest';
import {
  AppendNoteRequest,
  KeystoneAnswerRequest,
  NoteMemoryProposalRequest,
  NoteSettingsRequest,
  noteChunkId,
  paragraphLabel,
  paragraphsOf,
  parseNoteChunk,
} from '../src';

describe('paragraphsOf', () => {
  it('counts blocks between blank lines from 1, with offsets into the text', () => {
    const text = 'First line\nsecond line\n\nSecond block\n\n\nThird';
    const ps = paragraphsOf(text);
    expect(ps.map((p) => p.n)).toEqual([1, 2, 3]);
    expect(ps.map((p) => p.text)).toEqual(['First line\nsecond line', 'Second block', 'Third']);
    for (const p of ps) expect(text.slice(p.start, p.end)).toBe(p.text);
  });

  it('does not count a heading and gives it to the paragraphs below', () => {
    const ps = paragraphsOf(
      '# Pricing\n\nTiers are three.\n\n## Free tier\n\nIt has limits.\n\n# Hiring\n\nTwo roles.',
    );
    expect(ps.map((p) => p.text)).toEqual(['Tiers are three.', 'It has limits.', 'Two roles.']);
    expect(ps.map((p) => p.headings)).toEqual([['Pricing'], ['Pricing', 'Free tier'], ['Hiring']]);
  });

  it('keeps a fenced code block as one paragraph, blank lines inside it included', () => {
    const ps = paragraphsOf('Before\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\nAfter');
    expect(ps.map((p) => p.text)).toEqual(['Before', '```ts\nconst a = 1;\n\nconst b = 2;\n```', 'After']);
  });

  it('counts a heading line inside a code fence as code, and a note with no words as none', () => {
    expect(paragraphsOf('```\n# not a heading\n```').map((p) => p.n)).toEqual([1]);
    expect(paragraphsOf('')).toEqual([]);
    expect(paragraphsOf('\n\n  \n# Only a heading\n')).toEqual([]);
  });

  it('counts the same with Windows line ends once they are lines', () => {
    const ps = paragraphsOf('One\r\n\r\nTwo\r\n');
    expect(ps.map((p) => p.text.trim())).toEqual(['One', 'Two']);
  });
});

describe('a note passage id', () => {
  it('round-trips and refuses anything else', () => {
    const id = noteChunkId('note_01HZ', 3);
    expect(id).toBe('note:note_01HZ:3');
    expect(parseNoteChunk(id)).toEqual({ note_id: 'note_01HZ', paragraph: 3 });
    expect(parseNoteChunk('src_ab12:3:17')).toBeNull();
    expect(parseNoteChunk('note:note_01HZ:0')).toBeNull();
    expect(parseNoteChunk('note:note_01HZ:x')).toBeNull();
    expect(parseNoteChunk('note::3')).toBeNull();
    expect(paragraphLabel('Pricing', 3)).toBe('Pricing, ¶3');
  });
});

describe('the requests', () => {
  it('a memory proposal names a paragraph or a selection, not both and not neither', () => {
    expect(NoteMemoryProposalRequest.safeParse({ paragraph: 2 }).success).toBe(true);
    expect(NoteMemoryProposalRequest.safeParse({ selection: 'Always quote litres' }).success).toBe(true);
    expect(NoteMemoryProposalRequest.safeParse({}).success).toBe(false);
    expect(NoteMemoryProposalRequest.safeParse({ paragraph: 2, selection: 'abc def' }).success).toBe(false);
    expect(NoteMemoryProposalRequest.parse({ paragraph: 1 }).scope).toBe('notebook');
    // The words come from the note, so the request cannot carry free text as the proposal.
    expect(NoteMemoryProposalRequest.safeParse({ paragraph: 1, text: 'anything' }).success).toBe(false);
  });

  it('note settings change one thing or the other, and the level is one of three', () => {
    expect(NoteSettingsRequest.safeParse({ context: 'linked' }).success).toBe(true);
    expect(NoteSettingsRequest.safeParse({ agent_edits: 'direct' }).success).toBe(true);
    expect(NoteSettingsRequest.safeParse({}).success).toBe(false);
    expect(NoteSettingsRequest.safeParse({ context: 'everyone' }).success).toBe(false);
  });

  it('an append has words, and Keystone may name the one note an answer reads', () => {
    expect(AppendNoteRequest.safeParse({ text: '   ' }).success).toBe(false);
    expect(AppendNoteRequest.parse({ text: ' more ' }).text).toBe('more');
    const r = KeystoneAnswerRequest.parse({
      question: 'What did I decide?',
      note_id: 'note_1',
      read: { note: true },
    });
    expect(r.read).toEqual({ notebook: false, thread: false, note: true });
  });
});
