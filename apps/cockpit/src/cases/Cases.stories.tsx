/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: "This was wrong"
 *  Ref      |  UR3 · SC11 · contracts/cases.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every state the contract declares: the dialog ready,
 *           |  saving and failed; the case list loading, empty, with
 *           |  an error, with Core away, with failing, fixed and
 *           |  local-only cases, with a lot of data and hard text.
 *  How      |  Plain data only: the dialog body and the list are
 *           |  drawn from props, so no story calls Core.
 * ------------------------------------------------------------------
 */

import type { WrongCase } from '@nvx/contracts';
import type { ReactNode } from 'react';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { casesIntake } from '../contracts/cases';
import { CaseListView, type CaseListViewProps, WrongBody, type WrongBodyProps } from './Cases';

const wrap = (node: ReactNode) => (
  <div
    style={{
      padding: 12,
      minWidth: 0,
      height: '100%',
      boxSizing: 'border-box',
      overflow: 'auto',
      overscrollBehavior: 'contain',
    }}
  >
    {node}
  </div>
);

const none = () => undefined;

const body = (p: Partial<WrongBodyProps> = {}) =>
  wrap(
    <WrongBody
      action="shell.exec"
      resource="shell:npm run build"
      outcome="approved"
      state="ready"
      onSubmit={none}
      onCancel={none}
      {...p}
    />,
  );

const made = (over: Partial<WrongCase> = {}): WrongCase => ({
  id: 'case_1',
  created_at: '2026-11-13T03:00:00.000Z',
  decision_id: 'dec_1',
  direction: 'should_have_allowed',
  set: 'ordinary',
  status: 'open',
  fixed_at: null,
  principal: 'agent:default',
  action: 'shell.exec',
  resource: 'shell:npm run build',
  tier: 'gated',
  seen: 'ask',
  wanted: 'allow',
  note: null,
  redacted: false,
  private: false,
  ...over,
});

const list = (items: WrongCase[], p: Partial<CaseListViewProps> = {}) =>
  wrap(<CaseListView state="ready" items={items} onRetry={none} onFixed={none} onCopy={none} {...p} />);

const stories = defineStories({
  id: 'cases.intake',
  title: 'This was wrong (decision log)',
  minTile: [320, 320],
  maturity: 'draft',
  meta: { layer: 1, intent: 'write', attention: 'low' },
  contract: casesIntake,
  states: {
    loading: () => list([], { state: 'loading' }),
    empty: () => list([]),
    error: () => list([], { state: 'error' }),
    partial: na('Cases come whole from Core, or not at all (the error state).'),
    cancelled: na('Cancel closes the dialog and saves nothing; there is nothing long-running to cancel.'),
    offline: () => list([], { state: 'offline' }),
    private: na('A private notebook’s case is drawn as its own state, stays-here.'),
    noKey: na('Filing a case calls no model and needs no key.'),
    overBudget: na('Filing a case spends nothing.'),
    modelUnavailable: na('Filing a case calls no model.'),
    aLotOfData: (c: StoryCtx) =>
      list(
        c.list(30, (i) =>
          made({
            id: `case_${i}`,
            status: i % 3 === 0 ? 'fixed' : 'open',
            direction: i % 2 ? 'should_have_asked' : 'should_have_allowed',
            set: i % 2 ? 'redteam' : 'ordinary',
          }),
        ),
      ),
    hardText: (c: StoryCtx) => list([made({ action: c.str.model, resource: `shell:${c.str.sentence}` })]),
    dialog: () => body(),
    saving: () => body({ state: 'saving' }),
    saveFailed: () =>
      body({
        state: 'error',
        problem: 'This decision is already a case. Open Cases to see it.',
      }),
    failingCase: () => list([made()]),
    fixedCase: () => list([made({ status: 'fixed', fixed_at: '2026-11-14T03:00:00.000Z' })]),
    staysHere: () => list([made({ private: true, set: 'redteam', direction: 'should_have_asked' })]),
  },
});

export default stories;
