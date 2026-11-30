/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: Memory › Skills
 *  Ref      |  M13a · LI1 (docs/testing.md, States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The review of what NVX Ancile learned to do: nothing
 *           |  yet, a skill waiting with Publish, Edit and Reject, a
 *           |  published skill with a change an agent suggests (the
 *           |  lines that go and the lines that come), a skill you
 *           |  edited, what was turned down, a long list with hard
 *           |  words, and a list that will not load.
 *  How      |  The lists come from the fake Core, so the real hooks
 *           |  run. The edit form opens by clicking Edit (play).
 * ------------------------------------------------------------------
 */

import { renderSkill, type Skill, type SkillDetail } from '@nvx/contracts';
import { coreDown, quietCore } from '../../testbed/gallery/core';
import { defineStories, na, never } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { Skills } from './Skills';

const stage = { fill: true, at: ['tl'] } as const;

const skill = (c: StoryCtx, over: Partial<Skill> & Pick<Skill, 'id' | 'name'>): Skill => ({
  notebook_id: 'nb_gallery',
  steps: ['Read the weekly report', 'Write the totals into a note', 'Check the totals add up'],
  tools: ['fs_read', 'note_create'],
  checks: ['The note holds three totals'],
  state: 'proposed',
  rev: 1,
  edited: false,
  runs: ['run_1', 'run_2'],
  pending_patches: 0,
  created_at: c.ago(3_600_000),
  published_at: null,
  last_used_at: null,
  updated_at: c.ago(3_600_000),
  ...over,
});

function core(c: StoryCtx, skills: Skill[], detail?: SkillDetail) {
  quietCore(c);
  c.api('GET', '/notebooks', {
    items: [{ id: 'nb_gallery', title: 'Sales reports', counts: { sources: 0, threads: 0, notes: 0 } }],
  });
  c.api('GET', '/skills', { skills, cap: 30 });
  if (detail) c.api('GET', `/skills/${detail.skill.id}`, detail);
}

const withPatch = (c: StoryCtx): { list: Skill[]; detail: SkillDetail } => {
  const s = skill(c, {
    id: 'skl_2',
    name: 'Rename photos',
    state: 'published',
    rev: 3,
    steps: ['List the folder', 'Move each file to its new name'],
    tools: ['fs_list', 'fs_move'],
    pending_patches: 1,
    published_at: c.ago(86_400_000),
  });
  return {
    list: [s],
    detail: {
      skill: s,
      text: renderSkill(s),
      patches: [
        {
          id: 'skp_1',
          skill_id: 'skl_2',
          base_rev: 3,
          old: 'Move each file to its new name',
          new: 'Copy each file to its new name, then check the copy',
          run_id: 'run_9',
          state: 'pending',
          cleaned: false,
          created_at: c.ago(600_000),
          decided_at: null,
        },
      ],
    },
  };
};

export default defineStories({
  id: 'skills.review',
  title: 'Skills',
  minTile: [320, 360],
  maturity: 'draft',
  meta: { layer: 4, intent: 'inspect', attention: 'medium' },
  states: {
    loading: {
      render: (c) => {
        quietCore(c);
        c.api('GET', '/skills', never);
        return <Skills />;
      },
      stage,
    },
    empty: {
      render: (c) => {
        core(c, []);
        return <Skills />;
      },
      stage,
    },
    error: {
      render: (c) => {
        quietCore(c);
        c.api('GET', '/skills', coreDown);
        return <Skills />;
      },
      stage,
    },
    partial: na('A skill is read whole; a list is never half there.'),
    cancelled: na('Cancel in the edit form goes back to the card and saves nothing.'),
    offline: na('Without Core the list cannot load: see the error state, which says so.'),
    private: na('A skill belongs to one notebook and is read only there; a private notebook reads the same.'),
    noKey: na('Reviewing calls no model; describing a run falls back to its own record without one.'),
    overBudget: na('Reviewing spends nothing; a model describes a run only when one may and can.'),
    modelUnavailable: na('The review never names a model; a run is described by its own record instead.'),

    proposed: {
      render: (c) => {
        core(c, [skill(c, { id: 'skl_1', name: 'Summarise a sales report' })]);
        return <Skills />;
      },
      stage,
    },
    edit: {
      render: (c) => {
        core(c, [skill(c, { id: 'skl_1', name: 'Summarise a sales report' })]);
        return <Skills />;
      },
      stage,
      // The card's own Edit button (the first quiet one is Reject, which sends a call).
      play: [{ do: 'click', target: '.sk-actions button:text-is("Edit")' }],
    },
    suggestedChange: {
      render: (c) => {
        const p = withPatch(c);
        core(c, p.list, p.detail);
        return <Skills />;
      },
      stage,
    },
    yours: {
      render: (c) => {
        core(c, [
          skill(c, {
            id: 'skl_3',
            name: 'Weekly sales summary',
            state: 'published',
            edited: true,
            rev: 2,
            published_at: c.ago(86_400_000),
          }),
        ]);
        return <Skills />;
      },
      stage,
    },
    turnedDown: {
      render: (c) => {
        core(c, [
          skill(c, { id: 'skl_4', name: 'Summarise a sales report' }),
          skill(c, { id: 'skl_5', name: 'Old idea', state: 'rejected' }),
        ]);
        return <Skills />;
      },
      stage,
    },
    aLotOfData: {
      render: (c) => {
        core(
          c,
          c.list(24, (i) =>
            skill(c, {
              id: `skl_${i}`,
              name: `Skill number ${i}`,
              state: i % 3 === 0 ? 'proposed' : 'published',
            }),
          ),
        );
        return <Skills />;
      },
      stage,
    },
    hardText: {
      render: (c) => {
        core(c, [
          skill(c, {
            id: 'skl_h',
            name: c.str.title,
            steps: [c.str.paragraph, c.str.title],
            tools: [c.str.slug.replace(/-/g, '_')],
            checks: [c.str.paragraph],
          }),
        ]);
        return <Skills />;
      },
      stage,
    },
  },
});
