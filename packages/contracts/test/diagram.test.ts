/**
 * DI1: the diagram format and its checker. A failing diagram is answered with the exact problems, the same
 * way each time, so a model can fix it once; text that is not safe to draw is refused, not escaped later.
 */
import { describe, expect, it } from 'vitest';
import {
  checkDiagram,
  checkLayout,
  type DiagramProblemCode,
  diagramIdOf,
  NODE_TEXT_W,
  nodeBox,
  problemsText,
  textWidth,
  wrapLabel,
} from '../src/index';

const base = (over: Record<string, unknown> = {}): unknown => ({
  title: 'How a message is answered',
  nodes: [
    { id: 'web', label: 'Cockpit', kind: 'service' },
    { id: 'core', label: 'Core', kind: 'service' },
    { id: 'db', label: 'Postgres', kind: 'store' },
  ],
  links: [
    { from: 'web', to: 'core', kind: 'calls', label: 'HTTP' },
    { from: 'core', to: 'db', kind: 'writes' },
  ],
  ...over,
});

const codes = (input: unknown): DiagramProblemCode[] => {
  const c = checkDiagram(input);
  return c.ok ? [] : c.problems.map((p) => p.code);
};

describe('the diagram format', () => {
  it('accepts a small diagram and fills in kinds and empty lists', () => {
    const c = checkDiagram({ title: 'One', nodes: [{ id: 'a', label: 'Alone' }] });
    expect(c.ok).toBe(true);
    if (c.ok) {
      expect(c.spec.nodes[0]?.kind).toBe('component');
      expect(c.spec.links).toEqual([]);
      expect(c.spec.groups).toEqual([]);
    }
  });

  it('accepts evidence at a pinned commit, a group tree and a note that nothing points at', () => {
    const c = checkDiagram({
      title: 'Where answers come from',
      commit: 'a1b2c3d4e5f6',
      groups: [
        { id: 'core', label: 'Core' },
        { id: 'gateway', label: 'Gateway', parent: 'core' },
      ],
      nodes: [
        {
          id: 'conductor',
          label: 'Conductor',
          group: 'core',
          evidence: { file: 'services/core/src/conductor/pipeline.ts', line: 120 },
        },
        {
          id: 'registry',
          label: 'Registry',
          group: 'gateway',
          evidence: { file: 'services/core/src/gateway/registry.ts', line: 40, end_line: 90 },
        },
        { id: 'n1', label: 'Chosen by the router', kind: 'note' },
      ],
      links: [{ from: 'conductor', to: 'registry', kind: 'calls' }],
    });
    expect(c.ok, JSON.stringify(c)).toBe(true);
  });

  it('draws text in any direction: a Hebrew or Arabic label is a label', () => {
    expect(
      codes(
        base({
          nodes: [
            { id: 'a', label: 'שלום עולם', kind: 'service' },
            { id: 'b', label: 'مرحبا', kind: 'store' },
          ],
          links: [{ from: 'a', to: 'b', kind: 'flow' }],
        }),
      ),
    ).toEqual([]);
  });

  it('tells a model the exact shape problem', () => {
    const c = checkDiagram({ title: 'No nodes here' });
    expect(c.ok).toBe(false);
    if (!c.ok) {
      expect(c.problems[0]?.code).toBe('shape');
      expect(c.problems[0]?.where).toBe('nodes');
    }
    expect(codes('just words')).toEqual(['shape']);
  });
});

describe('the checker', () => {
  it('names a link to a node that does not exist, and lists the ids that do', () => {
    const c = checkDiagram(
      base({
        links: [
          { from: 'web', to: 'cache', kind: 'calls' },
          { from: 'web', to: 'core', kind: 'calls' },
          { from: 'core', to: 'db', kind: 'writes' },
        ],
      }),
    );
    expect(c.ok).toBe(false);
    if (!c.ok) {
      const p = c.problems.find((x) => x.code === 'unknown_node');
      expect(p?.message).toContain('"cache"');
      expect(p?.message).toContain('web, core, db');
    }
  });

  it('refuses a duplicate id, across nodes and groups', () => {
    expect(
      codes(
        base({
          nodes: [
            { id: 'a', label: 'One', kind: 'step' },
            { id: 'a', label: 'Two', kind: 'step' },
          ],
          links: [{ from: 'a', to: 'a', kind: 'calls' }],
        }),
      ),
    ).toContain('duplicate_id');
    expect(codes(base({ groups: [{ id: 'web', label: 'Web' }] }))).toContain('duplicate_id');
  });

  it('refuses ids that are not plain', () => {
    expect(
      codes(
        base({
          nodes: [
            { id: 'a b', label: 'Spaced', kind: 'step' },
            { id: 'c', label: 'C', kind: 'step' },
          ],
          links: [{ from: 'a b', to: 'c', kind: 'flow' }],
        }),
      ),
    ).toContain('bad_id');
  });

  it('refuses a node in a group that is not there, and a link to a group', () => {
    expect(
      codes(
        base({
          nodes: [
            { id: 'web', label: 'Cockpit', group: 'ui' },
            { id: 'core', label: 'Core' },
            { id: 'db', label: 'Postgres' },
          ],
        }),
      ),
    ).toContain('unknown_group');
    const c = checkDiagram(
      base({
        groups: [{ id: 'g', label: 'Group' }],
        links: [
          { from: 'web', to: 'g', kind: 'calls' },
          { from: 'web', to: 'core', kind: 'calls' },
          { from: 'core', to: 'db', kind: 'writes' },
        ],
      }),
    );
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.problems.find((p) => p.code === 'unknown_node')?.message).toContain('is a group');
  });

  it('refuses groups inside themselves and groups nested too deep', () => {
    expect(
      codes(
        base({
          groups: [
            { id: 'a', label: 'A', parent: 'b' },
            { id: 'b', label: 'B', parent: 'a' },
          ],
        }),
      ),
    ).toContain('group_cycle');
    const deep = ['g1', 'g2', 'g3', 'g4', 'g5'].map((id, i, all) => ({
      id,
      label: id,
      ...(i ? { parent: all[i - 1] as string } : {}),
    }));
    expect(codes(base({ groups: deep }))).toContain('group_too_deep');
  });

  it('allows a self-link only where a node calls itself', () => {
    expect(
      codes(
        base({
          links: [
            { from: 'web', to: 'core', kind: 'calls' },
            { from: 'core', to: 'db', kind: 'writes' },
            { from: 'core', to: 'core', kind: 'flow' },
          ],
        }),
      ),
    ).toContain('self_link');
    expect(
      codes(
        base({
          links: [
            { from: 'web', to: 'core', kind: 'calls' },
            { from: 'core', to: 'db', kind: 'writes' },
            { from: 'core', to: 'core', kind: 'calls' },
          ],
        }),
      ),
    ).toEqual([]);
  });

  it('refuses the same link twice', () => {
    expect(
      codes(
        base({
          links: [
            { from: 'web', to: 'core', kind: 'calls' },
            { from: 'web', to: 'core', kind: 'calls' },
            { from: 'core', to: 'db', kind: 'writes' },
          ],
        }),
      ),
    ).toContain('duplicate_link');
  });

  it('finds a node with no links, and a group of nodes nothing reaches', () => {
    const lonely = checkDiagram(
      base({
        nodes: [
          { id: 'web', label: 'Cockpit' },
          { id: 'core', label: 'Core' },
          { id: 'db', label: 'Postgres' },
          { id: 'spare', label: 'Spare' },
        ],
      }),
    );
    expect(lonely.ok).toBe(false);
    if (!lonely.ok)
      expect(lonely.problems.map((p) => [p.code, p.where])).toContainEqual(['isolated_node', 'spare']);
    // c and d call each other and nothing else points at them: the start of the diagram never gets there.
    const island = checkDiagram({
      title: 'Island',
      nodes: ['a', 'b', 'c', 'd'].map((id) => ({ id, label: id.toUpperCase(), kind: 'step' })),
      links: [
        { from: 'a', to: 'b' },
        { from: 'c', to: 'd' },
        { from: 'd', to: 'c' },
      ],
    });
    expect(island.ok).toBe(false);
    if (!island.ok) {
      const p = island.problems.find((x) => x.code === 'unreachable_node');
      expect(p?.message).toContain('Nodes c, d cannot be reached');
    }
  });

  it('lets a loop with no way in start from its first node, and a lone node stand alone', () => {
    expect(
      codes({
        title: 'Loop',
        nodes: [
          { id: 'a', label: 'A', kind: 'step' },
          { id: 'b', label: 'B', kind: 'step' },
        ],
        links: [
          { from: 'a', to: 'b' },
          { from: 'b', to: 'a' },
        ],
      }),
    ).toEqual([]);
    expect(codes({ title: 'One', nodes: [{ id: 'a', label: 'A' }] })).toEqual([]);
  });

  it('holds labels to their limits and says what to do', () => {
    const long = 'x'.repeat(60);
    const c = checkDiagram(
      base({
        nodes: [
          { id: 'web', label: long },
          { id: 'core', label: ' ' },
          { id: 'db', label: 'Postgres' },
        ],
      }),
    );
    expect(c.ok).toBe(false);
    if (!c.ok) {
      expect(c.problems.map((p) => p.code)).toEqual(
        expect.arrayContaining(['label_too_long', 'label_empty']),
      );
      expect(c.problems.find((p) => p.code === 'label_too_long')?.message).toContain('limit is 48');
    }
    expect(
      codes(
        base({
          links: [
            { from: 'web', to: 'core', label: 'y'.repeat(40) },
            { from: 'core', to: 'db' },
          ],
        }),
      ),
    ).toContain('label_too_long');
  });

  it('refuses text that is not safe to draw: control characters and direction overrides', () => {
    expect(
      codes(
        base({
          nodes: [
            { id: 'web', label: 'a\u202Eb' },
            { id: 'core', label: 'Core' },
            { id: 'db', label: 'DB' },
          ],
        }),
      ),
    ).toContain('unsafe_text');
    expect(
      codes(
        base({
          nodes: [
            { id: 'web', label: 'one\ntwo' },
            { id: 'core', label: 'Core' },
            { id: 'db', label: 'DB' },
          ],
        }),
      ),
    ).toContain('unsafe_text');
    expect(
      codes(
        base({
          nodes: [
            { id: 'web', label: 'Cockpit', detail: 'ok\nsecond line' },
            { id: 'core', label: 'Core' },
            { id: 'db', label: 'DB' },
          ],
        }),
      ),
    ).toEqual([]);
    expect(
      codes(
        base({
          nodes: [
            { id: 'web', label: 'Cockpit', detail: 'bad \u0007 bell' },
            { id: 'core', label: 'Core' },
            { id: 'db', label: 'DB' },
          ],
        }),
      ),
    ).toContain('unsafe_text');
  });

  it('holds evidence to a relative file and a pinned commit', () => {
    const node = (evidence: unknown, commit?: string) =>
      base({
        ...(commit ? { commit } : {}),
        nodes: [
          { id: 'web', label: 'Cockpit', evidence } as never,
          { id: 'core', label: 'Core' },
          { id: 'db', label: 'DB' },
        ],
      });
    expect(codes(node({ file: 'a/b.ts', line: 3 }, 'abcdef1'))).toEqual([]);
    expect(codes(node({ file: '/etc/passwd', line: 1 }, 'abcdef1'))).toContain('evidence_path');
    expect(codes(node({ file: 'C:/x/y.ts', line: 1 }, 'abcdef1'))).toContain('evidence_path');
    expect(codes(node({ file: '../secrets.env', line: 1 }, 'abcdef1'))).toContain('evidence_path');
    expect(codes(node({ file: 'a\\b.ts', line: 1 }, 'abcdef1'))).toContain('evidence_path');
    expect(codes(node({ file: 'a.ts', line: 9, end_line: 4 }, 'abcdef1'))).toContain('evidence_range');
    expect(codes(node({ file: 'a.ts', line: 1 }))).toContain('evidence_commit');
    expect(codes(node({ file: 'a.ts', line: 1 }, 'main'))).toContain('evidence_commit');
    expect(codes(node({ file: 'a.ts', line: 1, commit: 'abcdef1' }))).toEqual([]);
  });

  it('holds the size limits', () => {
    const nodes = Array.from({ length: 301 }, (_, i) => ({ id: `n${i}`, label: `Node ${i}`, kind: 'step' }));
    const links = nodes.slice(1).map((n, i) => ({ from: `n${i}`, to: n.id }));
    expect(codes({ title: 'Big', nodes, links })).toContain('too_many_nodes');
    expect(codes({ title: 'None', nodes: [] })).toContain('empty');
  });

  it('is the same answer every time, and lists at most twenty problems', () => {
    const nodes = Array.from({ length: 40 }, (_, i) => ({ id: `n${i}`, label: 'x'.repeat(60) }));
    const links = [{ from: 'n0', to: 'n1' }];
    const a = checkDiagram({ title: 'Many', nodes, links });
    const b = checkDiagram({ title: 'Many', nodes, links });
    expect(a).toEqual(b);
    if (!a.ok) {
      expect(a.problems).toHaveLength(20);
      expect(a.more).toBeGreaterThan(0);
      expect(problemsText(a)).toContain(`...and ${a.more} more.`);
    }
  });
});

describe('text fit', () => {
  it('refuses, before any layout, a label that needs more lines than its box has', () => {
    // 40 wide characters are within the label limit but run to four lines.
    const wide = '漢'.repeat(40);
    const c = checkDiagram(
      base({
        nodes: [
          { id: 'web', label: wide },
          { id: 'core', label: 'Core' },
          { id: 'db', label: 'DB' },
        ],
      }),
    );
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.problems.map((p) => p.code)).toContain('text_overflow');
    expect(
      codes(
        base({
          nodes: [
            { id: 'web', label: '漢字'.repeat(6) },
            { id: 'core', label: 'Core' },
            { id: 'db', label: 'DB' },
          ],
        }),
      ),
    ).toEqual([]);
  });

  it('wraps a label to the box and says when it had to cut', () => {
    const w = wrapLabel('Conductor and gateway and the permission gate and memory', NODE_TEXT_W);
    expect(w.lines.length).toBeLessThanOrEqual(3);
    for (const l of w.lines) expect(textWidth(l)).toBeLessThanOrEqual(NODE_TEXT_W + 0.001);
    const cut = wrapLabel('word '.repeat(60), NODE_TEXT_W);
    expect(cut.truncated).toBe(true);
    expect(cut.lines.at(-1)).toMatch(/…$/);
  });

  it('splits a word wider than the box instead of letting it run out', () => {
    const w = wrapLabel('x'.repeat(30), NODE_TEXT_W);
    for (const l of w.lines) expect(textWidth(l)).toBeLessThanOrEqual(NODE_TEXT_W + 0.001);
    expect(w.lines.join('')).toContain('x');
  });

  it('boxes are as tall as their lines', () => {
    expect(nodeBox('Short').h).toBeLessThan(
      nodeBox('A much longer label that needs more than one line to read').h,
    );
  });
});

describe('the layout check', () => {
  const box = (id: string, x: number, y: number, over = {}) => ({
    id,
    x,
    y,
    w: 184,
    h: 46,
    lines: [id],
    ...over,
  });

  it('passes boxes that are apart, inside their groups', () => {
    expect(
      checkLayout({
        nodes: [box('a', 20, 40, { group: 'g' }), box('b', 300, 40, { group: 'g' })],
        groups: [{ id: 'g', x: 0, y: 0, w: 520, h: 120 }],
        width: 520,
        height: 120,
      }),
    ).toEqual([]);
  });

  it('finds overlapping nodes, a node outside its group and groups that overlap', () => {
    const problems = checkLayout({
      nodes: [box('a', 0, 0), box('b', 100, 20), box('c', 600, 600, { group: 'g' })],
      groups: [
        { id: 'g', x: 0, y: 300, w: 200, h: 100 },
        { id: 'h', x: 100, y: 350, w: 200, h: 100 },
      ],
      width: 900,
      height: 900,
    });
    expect(problems.map((p) => p.code).sort()).toEqual(['group_overlap', 'node_overlap', 'outside_group']);
  });

  it('lets a group sit inside its parent', () => {
    expect(
      checkLayout({
        nodes: [box('a', 30, 50, { group: 'inner' })],
        groups: [
          { id: 'outer', x: 0, y: 0, w: 400, h: 200 },
          { id: 'inner', x: 10, y: 20, w: 300, h: 150, parent: 'outer' },
        ],
        width: 400,
        height: 200,
      }),
    ).toEqual([]);
  });

  it('finds text that does not fit its box', () => {
    const wide = checkLayout({
      nodes: [box('a', 0, 0, { lines: ['m'.repeat(40)] })],
      groups: [],
      width: 200,
      height: 60,
    });
    expect(wide.map((p) => p.code)).toEqual(['text_overflow']);
    const cut = checkLayout({
      nodes: [box('a', 0, 0, { lines: ['A long…'], truncated: true })],
      groups: [],
      width: 200,
      height: 60,
    });
    expect(cut.map((p) => p.code)).toEqual(['text_overflow']);
    const tall = checkLayout({
      nodes: [box('a', 0, 0, { lines: ['one', 'two', 'three', 'four'] })],
      groups: [],
      width: 200,
      height: 60,
    });
    expect(tall.map((p) => p.code)).toEqual(['text_overflow']);
  });
});

describe('the block an answer uses to refer to a diagram', () => {
  it('reads the id once it is whole, and nothing while it is still being written', () => {
    expect(diagramIdOf('dg_abcdefghij012345\n')).toBe('dg_abcdefghij012345');
    expect(diagramIdOf('dg_abcdefghij0123')).toBeNull();
    expect(diagramIdOf('{"title":"x"}')).toBeNull();
  });
});
