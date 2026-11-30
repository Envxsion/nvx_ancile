/**
 * ------------------------------------------------------------------
 *  Title    |  A shown question's answer, as the person's message
 *  Ref      |  apps/cockpit/src/surfaces/answerText.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Labels, never ids; empty fields left out; switches as
 *           |  Yes or No; nothing to send for an empty form.
 * ------------------------------------------------------------------
 */
import { describe, expect, it } from 'vitest';
import { answerAsMessage, surfaceAnswered } from '../src/surfaces/answerText';

const form = {
  id: 'sf_form1',
  kind: 'form' as const,
  spec: {
    ask: 'A few facts',
    fields: [
      {
        id: 'size',
        label: 'Data size in a year',
        type: 'one',
        options: [{ id: 'u10', label: 'Under 10 GB' }],
      },
      { id: 'team', label: 'Team skills', type: 'text' },
      { id: 'cloud', label: 'Managed cloud is fine', type: 'switch' },
      {
        id: 'needs',
        label: 'Needs',
        type: 'many',
        options: [
          { id: 'bi', label: 'BI tools' },
          { id: 'sso', label: 'Single sign-on' },
        ],
      },
      { id: 'notes', label: 'Anything else', type: 'long' },
    ],
  },
};

describe('answerAsMessage', () => {
  it('writes a form answer in labels, one line a field, leaving empty ones out', () => {
    expect(
      answerAsMessage(form, {
        values: { size: 'u10', team: 'SQL and Python', cloud: false, needs: ['bi', 'sso'], notes: '' },
      }),
    ).toBe(
      [
        '[Answered surface sf_form1] The person filled in your form "A few facts":',
        '- Data size in a year: Under 10 GB',
        '- Team skills: SQL and Python',
        '- Managed cloud is fine: No',
        '- Needs: BI tools, Single sign-on',
        'Left empty (optional): Anything else. Say what you assume for these.',
        'Carry on from here: do what you said you would with this answer, and do not ask these questions again.',
      ].join('\n'),
    );
  });
  it('writes a pick as its labels, with any free text', () => {
    const choices = {
      id: 'sf_pick1',
      kind: 'choices' as const,
      spec: {
        ask: 'Which?',
        options: [
          { id: 'pg', label: 'Postgres' },
          { id: 'duck', label: 'DuckDB' },
        ],
      },
    };
    expect(answerAsMessage(choices, { picked: 'duck' })).toMatch(
      /^\[Answered surface sf_pick1\] The person picked from your choices "Which\?": DuckDB\.\n/,
    );
    expect(answerAsMessage(choices, { picked: ['pg', 'duck'], other: 'or both' })).toContain(
      ': Postgres, DuckDB, or both.',
    );
  });
  it('has nothing to send for an empty form or another kind', () => {
    expect(answerAsMessage(form, { values: {} })).toBeNull();
    expect(answerAsMessage({ id: 'sf_c', kind: 'compare', spec: {} }, { picked: 'x' })).toBeNull();
  });
  it('knows an answer sent from a card, and nothing a person typed', () => {
    expect(surfaceAnswered('[Answered surface sf_ab12] The person picked')).toBe('sf_ab12');
    expect(surfaceAnswered('I answered the surface')).toBeNull();
    expect(surfaceAnswered(' [Answered surface sf_ab12]')).toBeNull();
  });
});
