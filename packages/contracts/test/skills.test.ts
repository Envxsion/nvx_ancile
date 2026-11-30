/**
 * M13a (contracts): the text a skill is read as, how a passage is counted, and what "the same kind of task" means.
 */
import { describe, expect, it } from 'vitest';
import {
  occurrences,
  parseSkillText,
  renderSkill,
  SKILL_LIMITS,
  SkillBody,
  sameKind,
  skillWords,
} from '../src/skills';

const body = {
  steps: ['Open the weekly report', 'Copy the totals into a note', 'Check the totals add up'],
  tools: ['fs_read', 'note_create'],
  checks: ['The note has three totals'],
};

describe('a skill as text', () => {
  it('reads back exactly what it wrote', () => {
    const text = renderSkill(body);
    expect(text).toBe(
      [
        'Steps:',
        '1. Open the weekly report',
        '2. Copy the totals into a note',
        '3. Check the totals add up',
        'Tools: fs_read, note_create',
        'Checks:',
        '- The note has three totals',
      ].join('\n'),
    );
    expect(parseSkillText(text)).toEqual({ ok: true, body });
  });

  it('refuses text that is no longer a skill, and says why', () => {
    expect(parseSkillText('Steps:\n1. one\nChecks:\n- c')).toEqual({
      ok: false,
      why: 'there is no Tools line',
    });
    const r = parseSkillText('Steps:\nfirst do this\nTools: a\nChecks:');
    expect(r.ok).toBe(false);
    expect(parseSkillText('Hello\nSteps:\n1. a\nTools: a\nChecks:').ok).toBe(false);
    // no step at all
    expect(parseSkillText('Steps:\nTools: a\nChecks:').ok).toBe(false);
    // a tool name that is not one
    expect(parseSkillText('Steps:\n1. a\nTools: rm -rf /\nChecks:').ok).toBe(false);
  });

  it('keeps every list inside its limit', () => {
    expect(SkillBody.safeParse({ ...body, steps: Array(SKILL_LIMITS.steps + 1).fill('x') }).success).toBe(
      false,
    );
    expect(SkillBody.safeParse({ ...body, checks: Array(SKILL_LIMITS.checks + 1).fill('x') }).success).toBe(
      false,
    );
    expect(SkillBody.safeParse({ ...body, steps: [] }).success).toBe(false);
  });
});

describe('counting a passage', () => {
  it('counts overlapping places, so a patch is never applied to a guess', () => {
    expect(occurrences('aaa', 'aa')).toBe(2);
    expect(occurrences('abc', 'd')).toBe(0);
    expect(occurrences('abc', '')).toBe(0);
    expect(occurrences(renderSkill(body), 'the totals')).toBe(2);
  });
});

describe('the same kind of task', () => {
  it('needs nearly the same tools and the same few words', () => {
    const a = { label: 'Summarise the weekly sales report', tools: ['fs_read', 'note_create'] };
    expect(
      sameKind(a, { label: 'Summarise the monthly sales report', tools: ['note_create', 'fs_read'] }),
    ).toBe(true);
    // the same tools, another job
    expect(sameKind(a, { label: 'Rename holiday photos', tools: ['fs_read', 'note_create'] })).toBe(false);
    // the same words, other tools
    expect(sameKind(a, { label: 'Summarise the weekly sales report', tools: ['terminal_run'] })).toBe(false);
    // nothing to compare is never the same
    expect(sameKind({ label: '', tools: [] }, { label: '', tools: [] })).toBe(false);
  });

  it('keeps the words that say what a task is about, once each', () => {
    expect(skillWords('Please summarise the Summarise report for the team')).toEqual([
      'summarise',
      'report',
      'team',
    ]);
  });
});
