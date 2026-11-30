/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the approval card
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The question the agent stops to ask (ApprovalDialog),
 *           |  in the protected layer where it is drawn for real:
 *           |  a gated request with the patterns it can be remembered
 *           |  by, a critical one that can only be approved once,
 *           |  several waiting at once, one whose arguments can be
 *           |  changed first, and the answer on its way, refused or
 *           |  lost to a Core that stopped answering.
 *  How      |  A stage: the dialog is fixed to the window and may
 *           |  never be covered or run off it, in any window or at any
 *           |  dial. The answer buttons are clicked with real input.
 * ------------------------------------------------------------------
 */

import { coreDown, coreError, quietCore } from '../../testbed/gallery/core';
import { defineStories, na, never } from '../../testbed/gallery/define';
import type { Step, StoryCtx } from '../../testbed/gallery/types';
import { approvalCard } from '../contracts/approvalCard';
import { criticalApproval, approval as demoApproval, notebooks } from '../fixtures/demo';
import { keys } from '../lib/data';
import type { PendingApproval } from '../lib/types';
import { Toaster } from '../notify/Toaster';
import { useUi } from '../state/ui';
import { ApprovalDialog } from './ApprovalDialog';

const THREAD = 'thr_gallery';

const request = (c: StoryCtx, over: Partial<PendingApproval> = {}): PendingApproval => ({
  ...demoApproval,
  threadId: THREAD,
  tool: c.hard ? c.str.slug : demoApproval.tool,
  resource: c.hard ? c.str.path : demoApproval.resource,
  argsPreview: c.hard ? c.str.command : demoApproval.argsPreview,
  reason: c.hard ? c.str.paragraph : demoApproval.reason,
  suggestions: c.list({ normal: 3, hard: 30 }, (i) =>
    i === 0 ? (c.hard ? c.str.path : demoApproval.resource) : `fs:/workspace/${'folder/'.repeat(i)}**`,
  ),
  ...over,
});

function card(c: StoryCtx, a: PendingApproval, waiting: PendingApproval[] = []) {
  quietCore(c);
  c.query(keys.notebooks, notebooks);
  c.query(['permissions', 'preset'], 'balanced');
  c.api('GET', '/permissions/preset', { preset: 'balanced' });
  c.query(keys.approvals, [a, ...waiting]);
  c.query(keys.threads, {
    pages: [
      {
        items: [
          {
            id: THREAD,
            title: c.hard ? c.str.title : 'Sodium-ion or LFP?',
            notebookId: notebooks[0]?.id ?? null,
            updatedAt: c.ago(60_000),
            branches: 1,
          },
        ],
        next: null,
      },
    ],
    pageParams: [null],
  });
  useUi.setState({ demo: false });
  useUi.getState().setApproval(true, a.id);
  return (
    <>
      <ApprovalDialog approval={a} />
      <Toaster />
    </>
  );
}

const waiting = (c: StoryCtx, n: number) =>
  c.list(n, (i) => ({ ...request(c), id: `apr_other_${i}`, resource: `fs:/workspace/other-${i}.md` }));

const answer: Step[] = [{ do: 'click', target: 'button.ap-btn--primary[data-protected-action]', page: true }];
const stage = { width: 480, at: ['centre', 'tl', 'br'] } as const;

export default defineStories({
  id: 'approvals.card',
  title: 'Approval card',
  minTile: [360, 320],
  maturity: 'draft',
  meta: { layer: 5, intent: 'write', attention: 'high' },
  contract: approvalCard,
  states: {
    loading: {
      render: (c) => {
        c.api('POST', '/approvals/*', never);
        return card(c, request(c));
      },
      play: answer,
      stage,
    },
    empty: na('A request always names its tool, action and resource; there is no empty card.'),
    error: {
      render: (c) => {
        c.api(
          'POST',
          '/approvals/*',
          coreError(
            'approval.expired',
            'This request has already been answered',
            'It was settled from another window. Nothing more to do.',
          ),
          409,
        );
        return card(c, request(c));
      },
      play: answer,
      stage,
    },
    partial: { render: (c) => card(c, request(c), waiting(c, 4)), stage },
    cancelled: na(
      'Closing the card with "Decide later" leaves the request waiting; there is nothing to undo.',
    ),
    offline: {
      render: (c) => {
        c.api('POST', '/approvals/*', coreDown);
        return card(c, request(c));
      },
      play: answer,
      stage,
    },
    private: na(
      "The card shows the tool, action and resource; the notebook is a title only, and what leaves the machine is the permission engine's business.",
    ),
    noKey: na('Approving does not use a provider key.'),
    overBudget: na('The permission engine asks about spending as a critical request (see critical).'),
    modelUnavailable: na('Approving does not call a model.'),

    gated: { render: (c) => card(c, request(c)), stage },
    critical: {
      render: (c) =>
        card(c, {
          ...criticalApproval,
          threadId: THREAD,
          argsPreview: c.hard ? c.str.command : criticalApproval.argsPreview,
        }),
      stage,
    },
    editable: {
      render: (c) =>
        card(c, {
          ...request(c),
          argsEditable: true,
          args: { path: c.hard ? c.str.path : '/workspace/board-summary.md', content: c.str.paragraph },
        }),
      stage,
    },
  },
});
