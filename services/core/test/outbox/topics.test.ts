/**
 * Knowledge's topic table (services/knowledge/ancile_knowledge/bus_topics.json) is held to the registry in
 * packages/contracts: change one and this fails, so the two services cannot drift apart on what a topic
 * means, how it merges, how long it is kept, or what key orders it.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { OUTBOX_TOPICS, TOPICS, type Topic } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';

interface Table {
  publishes: Record<
    string,
    {
      v: number;
      durability: string;
      merge: string;
      retention_days: number;
      key: { field?: string; const?: string };
      scope: string | null;
    }
  >;
  consumes: string[];
}
const table = JSON.parse(
  readFileSync(
    fileURLToPath(new URL('../../../knowledge/ancile_knowledge/bus_topics.json', import.meta.url)),
    'utf8',
  ),
) as Table;

const registry = TOPICS as unknown as Record<string, Topic<unknown>>;

describe("Knowledge's side of the topic registry", () => {
  it('lists exactly the topics the registry says Knowledge publishes', () => {
    const declared = Object.values(registry)
      .filter((t) => t.publishers.includes('knowledge'))
      .map((t) => t.name)
      .sort();
    expect(Object.keys(table.publishes).sort()).toEqual(declared);
  });

  it.each(Object.keys(table.publishes))(
    '%s agrees on version, durability, merge, retention and key',
    (name) => {
      const mine = table.publishes[name] as Table['publishes'][string];
      const theirs = registry[name] as Topic<unknown>;
      expect(mine.v).toBe(theirs.v);
      expect(mine.durability).toBe(theirs.durability);
      expect(mine.merge).toBe(theirs.merge);
      expect(mine.retention_days).toBe(theirs.retention_days);
      const fixture = theirs.versions[theirs.versions.length - 1]?.fixtures[0] as Record<string, unknown>;
      const expected = mine.key.field ? String(fixture[mine.key.field]) : mine.key.const;
      expect(theirs.key?.(fixture)).toBe(expected);
    },
  );

  it('a topic scoped to a source is one that has a source id to scope by', () => {
    for (const [name, t] of Object.entries(table.publishes)) {
      const fixture = registry[name]?.versions.at(-1)?.fixtures[0] as Record<string, unknown>;
      if (t.scope === 'source') expect(typeof fixture.source_id).toBe('string');
    }
  });

  it('subscribes only to topics Core publishes and a service may read', () => {
    for (const name of table.consumes) {
      const t = registry[name] as Topic<unknown>;
      expect(t.publishers).toContain('core');
      expect(Object.keys(OUTBOX_TOPICS)).toContain(name);
    }
  });

  it('every message that crosses fits what the outbox allows: a declared, valid fixture', () => {
    for (const name of [...Object.keys(table.publishes), ...table.consumes]) {
      const t = registry[name] as Topic<unknown>;
      for (const v of t.versions)
        for (const f of v.fixtures) expect(JSON.stringify(f).length).toBeLessThan(8 * 1024);
    }
  });
});
