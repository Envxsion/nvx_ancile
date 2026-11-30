/**
 * ------------------------------------------------------------------
 *  Title    |  Surface calls in the words models already use
 *  Ref      |  DESIGN.md §13.24
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The two forms Sonnet 5.5 sent in a real turn, refused
 *           |  then and drawn now; the usual names for choices,
 *           |  compare and action; and the safety rules unchanged.
 * ------------------------------------------------------------------
 */
import { describe, expect, it } from 'vitest';
import { checkSurface, normaliseSurfaceCall } from '../src';

const check = (call: unknown) => checkSurface(normaliseSurfaceCall(call).call);

describe('normaliseSurfaceCall', () => {
  it("draws Sonnet's first form: title for ask, select types, string options, no submit", () => {
    const call = {
      kind: 'form',
      spec: {
        title: 'Database choice: what I need to know',
        fields: [
          { id: 'data_volume', type: 'text', label: 'Expected data size now and in 12 months' },
          {
            id: 'ingest',
            type: 'select',
            label: 'How does data arrive?',
            options: [
              'Batch loads (hourly/daily)',
              'Continuous stream / frequent small writes',
              'Both',
              'Not sure',
            ],
          },
          { id: 'concurrency', type: 'text', label: 'Concurrent users or dashboards' },
          {
            id: 'hosting',
            type: 'select',
            label: 'Hosting preference',
            options: ['Managed cloud service', 'Self-hosted', 'Embedded / single machine', 'No preference'],
          },
        ],
      },
    };
    const { call: n, notes } = normaliseSurfaceCall(call);
    expect(notes.join(' ')).toMatch(/title read as ask/);
    const r = checkSurface(n);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const spec = r.call.spec as {
      ask: string;
      submit: string;
      fields: { type: string; options?: { id: string }[] }[];
    };
    expect(spec.ask).toBe('Database choice: what I need to know');
    expect(spec.submit).toBe('Send answers');
    expect(spec.fields[1]?.type).toBe('one');
    const ids = spec.fields[1]?.options?.map((o) => o.id) ?? [];
    expect(ids[0]).toBe('batch_loads_hourly_daily');
    expect(new Set(ids).size).toBe(4);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9][a-z0-9_]*$/);
  });

  it("draws Sonnet's second form, whose labels ran to 49 characters", () => {
    const r = check({
      kind: 'form',
      spec: {
        ask: 'A few facts will let me narrow the database choice.',
        fields: [
          {
            id: 'ingest',
            type: 'text',
            label: 'How data arrives (batch, streaming, both)',
            checks: { required: true },
          },
          { id: 'queries', type: 'text', label: 'Typical queries (dashboards, ad-hoc, time-series)' },
          { id: 'latency', type: 'text', label: 'Latency needed (sub-second, seconds, minutes)' },
        ],
        submit: 'Send answers',
      },
    });
    expect(r.ok).toBe(true);
  });

  it('reads the usual names for choices, compare and action', () => {
    expect(
      check({ kind: 'choices', spec: { question: 'Which one?', choices: ['Postgres', 'SQLite', 'DuckDB'] } })
        .ok,
    ).toBe(true);
    const cmp = check({
      kind: 'compare',
      spec: {
        title: 'Databases',
        columns: ['Setup', 'Analytics speed'],
        rows: [
          { name: 'Postgres', values: { Setup: 'A server', 'Analytics speed': 'Good' } },
          { name: 'DuckDB', values: { Setup: 'One file', 'Analytics speed': 'Very fast' } },
        ],
      },
    });
    expect(cmp.ok).toBe(true);
    if (cmp.ok) {
      const spec = cmp.call.spec as { items: { label: string; cells: string[] }[] };
      expect(spec.items[1]).toEqual({ id: 'DuckDB', label: 'DuckDB', cells: ['One file', 'Very fast'] });
    }
    const act = normaliseSurfaceCall({
      kind: 'action',
      spec: {
        title: 'Next',
        description: 'Run the checks',
        buttons: [{ text: 'Run checks', command: 'checks.run' }],
      },
    }).call as { spec: { why: string; actions: unknown[] } };
    expect(act.spec.why).toBe('Run the checks');
    expect(act.spec.actions).toEqual([{ id: 'run_checks', label: 'Run checks', action: 'checks.run' }]);
  });

  it('keeps every safety rule: a field asking for a secret is still refused', () => {
    const r = check({
      kind: 'form',
      spec: {
        title: 'Connect',
        fields: [
          { name: 'host', type: 'string', label: 'Host' },
          { name: 'password', type: 'password', label: 'Password' },
        ],
      },
    });
    expect(r.ok).toBe(false);
  });

  it('leaves a kind it does not know, and a call with no spec, as they are', () => {
    const a = { kind: 'diagram', spec: { title: 'x' } };
    expect(normaliseSurfaceCall(a).call).toBe(a);
    const b = { kind: 'form' };
    expect(normaliseSurfaceCall(b).call).toBe(b);
  });
});
