/**
 * ------------------------------------------------------------------
 *  Title    |  What the source tools may reach (S1)
 *  Ref      |  ROADMAP.md S1 · conductor/source-access.ts · docs/scopes.md
 *  ID       |  core/test
 * ------------------------------------------------------------------
 *  Purpose  |  A source tool reads under the same rules retrieval
 *           |  reads under: a scope that lists sources limits the
 *           |  tool to them, a scope that lists none leaves the
 *           |  notebook unread, linked notebooks come only as the
 *           |  link check lends them (a private notebook's sources
 *           |  are not lent to a reader that may leave the machine),
 *           |  and a reader that keeps its data here embeds its
 *           |  query here.
 * ------------------------------------------------------------------
 */

import type { EffectiveScope } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { sourceAccess } from '../../src/conductor/source-access';
import type { TurnLinks } from '../../src/links/service';
import { DEFAULT_SCOPE } from '../../src/scopes/resolve';

const scope = (over: Partial<EffectiveScope['scope']> = {}, priv = false): EffectiveScope =>
  ({ private: priv, scope: { ...DEFAULT_SCOPE, ...over } }) as unknown as EffectiveScope;

const link = (id: string, sourceIds?: string[]) => ({
  linkId: id,
  source: 'link' as const,
  via: 'thread' as const,
  notebookId: `nbk_${id}`,
  title: id,
  sourceIds,
});

const links = (notebooks: ReturnType<typeof link>[]): { forTurn: () => Promise<TurnLinks> } => ({
  forTurn: async () => ({ notebooks, summaries: [], skipped: [] }),
});

const at = { notebookId: 'nbk_own', threadId: 'thr_1' };

describe('what a source tool may reach', () => {
  it('is the whole notebook, and nothing linked, when nothing limits it', async () => {
    const access = await sourceAccess({
      scopes: { effective: async () => scope() },
      notebookTitle: async () => 'Pumps',
    })(at);
    expect(access).toEqual({
      own: { notebookId: 'nbk_own', title: 'Pumps', sourceIds: undefined },
      linked: [],
      localOnly: false,
    });
  });

  it('is only the sources a scope lists, and nothing of the notebook when it lists none', async () => {
    const some = await sourceAccess({ scopes: { effective: async () => scope({ sources: ['src_1'] }) } })(at);
    expect(some.own?.sourceIds).toEqual(['src_1']);
    const none = await sourceAccess({ scopes: { effective: async () => scope({ sources: [] }) } })(at);
    expect(none.own).toBeNull();
  });

  it('reads linked notebooks as the link check lent them, and not a private one it left out', async () => {
    // forTurn already refused the private notebook (it is in `skipped`, not `notebooks`).
    const lent = await sourceAccess({
      scopes: { effective: async () => scope() },
      links: links([link('specs', ['src_9'])]),
    })(at);
    expect(lent.linked.map((l) => [l.notebookId, l.sourceIds])).toEqual([['nbk_specs', ['src_9']]]);
    const refused = await sourceAccess({ scopes: { effective: async () => scope() }, links: links([]) })(at);
    expect(refused.linked).toEqual([]);
  });

  it('embeds the query here for a private notebook or one whose data may not leave', async () => {
    expect((await sourceAccess({ scopes: { effective: async () => scope({}, true) } })(at)).localOnly).toBe(
      true,
    );
    expect(
      (await sourceAccess({ scopes: { effective: async () => scope({ data_leaves_machine: false }) } })(at))
        .localOnly,
    ).toBe(true);
    expect((await sourceAccess({ scopes: { effective: async () => scope() } })(at)).localOnly).toBe(false);
  });

  it('reads without links when they cannot be read, and without a scope it cannot read', async () => {
    const access = await sourceAccess({
      scopes: {
        effective: async () => {
          throw new Error('scopes down');
        },
      },
      links: {
        forTurn: async () => {
          throw new Error('links down');
        },
      },
    })(at);
    expect(access.linked).toEqual([]);
    expect(access.own?.notebookId).toBe('nbk_own');
  });

  it('has nothing to reach outside a notebook with no links', async () => {
    const access = await sourceAccess({ scopes: { effective: async () => scope() } })({ threadId: 'thr_1' });
    expect(access.own).toBeNull();
    expect(access.linked).toEqual([]);
  });
});
