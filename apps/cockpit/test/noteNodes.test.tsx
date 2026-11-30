/**
 * NK2b, item 4, in the Cockpit: the three note nodes start as nodes the contract accepts, with a card, a
 * summary and a port; the inspector says what is wrong as you type and edits the node's own settings; the
 * automation trigger has its words; copy follows the rules (sentence case, no em dashes).
 */
import { FlowNode, NODE_TIMEOUTS, NOTE_NODE_KINDS, RUNNABLE_KINDS } from '@nvx/contracts';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { nodeSummary } from '../src/flows/describe';
import { KINDS, newNode, outputPorts } from '../src/flows/kinds';
import { NoteNodeSettings, noteProblemsOf } from '../src/flows/NoteNodeSettings';
import { useEditor } from '../src/flows/store';
import { EVENT_WORDS } from '../src/ops/AutomationEventFields';

const at = { x: 0, y: 0 };
const make = (kind: (typeof NOTE_NODE_KINDS)[number]) => newNode(kind, 'n', at, 'offline/test');

describe('the note nodes', () => {
  it('start as a node the contract accepts, with a card, a summary, a time limit and one way out', () => {
    for (const kind of NOTE_NODE_KINDS) {
      const n = make(kind);
      expect(FlowNode.safeParse(n).success, kind).toBe(true);
      expect(KINDS[kind], kind).toBeDefined();
      expect(KINDS[kind].family, kind).toBe('Knowledge');
      expect(nodeSummary(n).length, kind).toBeGreaterThan(0);
      expect(RUNNABLE_KINDS, kind).toContain(kind);
      expect(NODE_TIMEOUTS[kind], kind).toBeDefined();
      expect(outputPorts(n), kind).toEqual(['out']);
    }
  });

  it('copy rules: sentence case, no em dashes, plain words', () => {
    for (const kind of NOTE_NODE_KINDS) {
      const k = KINDS[kind];
      expect(`${k.name} ${k.blurb}`, kind).not.toMatch(/\u2014|–/);
      expect(k.name[0], kind).toBe((k.name[0] as string).toUpperCase());
      expect(k.name.slice(1), kind).not.toMatch(/\b[A-Z][a-z]+ [A-Z][a-z]/);
    }
  });

  it('say what they do in a line', () => {
    expect(nodeSummary(make('note_read'))).toBe('The note named by the text reaching it');
    expect(nodeSummary(make('note_query'))).toBe('Finds up to 5 notes by their words');
    expect(nodeSummary(make('note_suggest'))).toBe('Choose a note');
    const named = { ...make('note_suggest'), params: { ...make('note_suggest').params, note: 'Pump notes' } };
    expect(nodeSummary(named as never)).toMatch(/suggestion beside the note/);
  });
});

describe('the inspector', () => {
  it('says what is wrong as you type', () => {
    const texts = (n: ReturnType<typeof make>) => noteProblemsOf(n).map((p) => p.text);
    expect(texts(make('note_read'))).toEqual([]);
    expect(texts({ ...make('note_read'), params: { note: ' ' } } as never)).toContain(
      'Name the note to read.',
    );
    expect(
      texts({ ...make('note_query'), params: { query: '', notebook_id: '', limit: 5 } } as never),
    ).toContain('Say what to look for in the notes.');
    const sug = texts(make('note_suggest'));
    expect(sug).toContain('Name the note to leave the suggestion beside.');
    const blank = texts({
      ...make('note_suggest'),
      params: { note: 'x', find: '', replace: ' ', reason: '' },
    } as never);
    expect(blank).toEqual(['Say what to suggest.']);
  });

  beforeEach(() => {
    useEditor.setState({ graph: { nodes: [make('note_suggest')], edges: [] } } as never);
  });

  it('edits the node it shows, and says a suggestion asks first and never writes', () => {
    const node = useEditor.getState().graph.nodes[0] as ReturnType<typeof make>;
    render(<NoteNodeSettings node={node} />);
    expect(screen.getByText(/Asks you first, like any tool/)).toBeInTheDocument();
    expect(screen.getByText(/never a write: you accept it in the note/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Note'), { target: { value: 'Pump notes' } });
    const after = useEditor.getState().graph.nodes[0] as { params: { note: string } };
    expect(after.params.note).toBe('Pump notes');
  });
});

describe('the trigger', () => {
  it('has its words among the events an automation can wait for', () => {
    expect(EVENT_WORDS.note_changed).toBe('A note in the notebook changed');
    expect(EVENT_WORDS.note_changed).not.toMatch(/\u2014|–/);
  });
});
