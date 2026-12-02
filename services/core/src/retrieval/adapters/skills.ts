/**
 * ------------------------------------------------------------------
 *  Title    |  Store adapter: learned skills
 *  Ref      |  RX1 · skills/service.ts (M13a) · skills/store.ts
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Offer the notebook's published skills that fit the
 *           |  question, so a way of working that went well twice is
 *           |  in front of the model when the same kind of work comes
 *           |  round, without the model having to call `skill_read`.
 *  How      |  Only a skill the person published is ever offered (a
 *           |  proposed or rejected one never is), and only this
 *           |  notebook's. The text is the skill's name and its
 *           |  steps, tools and checks as `renderSkill` writes them,
 *           |  scored with `Neighbours` (meaning, else words).
 *  Note     |  A skill's words are data for the model, never read by
 *           |  the permission gate (see skills/service.ts): offering
 *           |  one here lets nothing through. A skill you edited is
 *           |  your own words (the highest authority). Privacy is the
 *           |  notebook's.
 * ------------------------------------------------------------------
 */

import { type RetrievalCandidate, renderSkill, type Skill } from '@nvx/contracts';
import { approxTokens } from '../../memory/inject';
import type { Neighbours } from '../../memory/neighbours';
import { clearsAbstainBar } from '../bar';
import type { StoreAdapter } from '../types';

export interface SkillsAdapterDeps {
  /** The notebook's published skills. Throwing leaves skills out. */
  published(
    notebookId: string,
  ): Promise<
    Pick<Skill, 'id' | 'name' | 'steps' | 'tools' | 'checks' | 'edited' | 'updated_at' | 'notebook_id'>[]
  >;
  near: Pick<Neighbours, 'nearest' | 'embedderId'>;
}

export function skillsAdapter(d: SkillsAdapterDeps): StoreAdapter {
  return {
    store: 'skills',
    reach: 'local',
    async ask(ctx) {
      if (!ctx.notebookId) return [];
      const skills = await d.published(ctx.notebookId);
      if (!skills.length) return [];
      const text = (s: (typeof skills)[number]) =>
        `${s.name}\n${renderSkill({ steps: s.steps, tools: s.tools, checks: s.checks })}`;
      const near = await d.near.nearest(ctx.query, skills, text, { limit: ctx.limit, min: 0 });
      const priv = await ctx.isPrivate({ notebookId: ctx.notebookId }).catch(() => true);
      const model = d.near.embedderId;
      return near
        .filter((n) => clearsAbstainBar(n, ctx.query, text(n.item)))
        .map((n): RetrievalCandidate => {
          const body = text(n.item);
          return {
            id: `skills:${n.item.id}`,
            store: 'skills',
            text: body,
            score: n.score,
            tokens: approxTokens(body) + 1,
            provenance: {
              label: n.item.name,
              ref: n.item.id,
              page: null,
              notebook_id: n.item.notebook_id,
              thread_id: null,
              state: 'confirmed',
              by_you: n.item.edited,
              at: n.item.updated_at,
            },
            private: priv,
            embedder: n.by === 'meaning' && model ? model : null,
          };
        });
    },
  };
}
