/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the notebook's folders and the link card
 *  Ref      |  RP2b · LI1 (docs/testing.md,
 *           |  States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The states of the folders view and the link card: a
 *           |  project folder alone, with a read only and a read and
 *           |  write link, many links with long names, no project
 *           |  folder, and the card for an offer made from a message,
 *           |  for a write, and for a blocked reach ("I can't reach
 *           |  payments-api yet. Link it?").
 *  How      |  The views are pure: they take the data Core would
 *           |  send and do nothing when tapped.
 * ------------------------------------------------------------------
 */

import type { LinkedFolder, NotebookFolders, ReachOffer } from '@nvx/contracts/reach';
import { defineStories, na } from '../../testbed/gallery/define';
import reachContract from '../contracts/reach.contract';
import { FoldersBody } from './FoldersView';
import { LinkCard } from './LinkCard';

const NB = 'nb_gallery';
const noop = () => undefined;
const no = () => false;

const link = (
  label: string,
  mode: 'read' | 'write',
  origin: LinkedFolder['origin'] = 'message',
): LinkedFolder => ({
  id: `lnk_${label}`,
  notebook_id: NB,
  path: `C:/code/${label}`,
  label,
  mode,
  origin,
  created_at: '2026-11-23T09:00:00.000Z',
});

const offer = (over: Partial<ReachOffer>): ReachOffer => ({
  id: 'ofr_1',
  notebook_id: NB,
  thread_id: 'thr_gallery',
  path: 'C:/code/payments-api',
  label: 'payments-api',
  mode: 'read',
  origin: 'message',
  reason: 'You named payments-api in your message.',
  how: 'card',
  state: 'offered',
  created_at: '2026-11-23T09:00:00.000Z',
  ...over,
});

const data = (over: Partial<NotebookFolders>): NotebookFolders => ({
  notebook_id: NB,
  main: { path: 'C:/code/app', label: 'app' },
  linked: [],
  offers: [],
  scratch: null,
  ...over,
});

const frame = (children: React.ReactNode) => <div style={{ padding: 8, maxWidth: 640 }}>{children}</div>;

export default defineStories({
  id: 'reach.folders',
  title: 'Notebook folders and the link card',
  minTile: [260, 680],
  maturity: 'draft',
  contract: reachContract,
  meta: { layer: 2, intent: 'write', attention: 'low' },
  states: {
    loading: na('One plain line, "Reading the folders…", while Core answers; it has no look of its own.'),
    // A project folder and nothing linked: the page says so and offers one quiet action.
    empty: () => frame(<FoldersBody data={data({})} onLink={no} />),
    error: na('A refused folder is a notice from the notification centre; the view keeps its list.'),
    // A read only link and a read and write link beside the project folder, with the scratch note.
    partial: () =>
      frame(
        <FoldersBody
          data={data({
            linked: [link('payments-api', 'read'), link('shared-lib', 'write', 'manual')],
            scratch: 'C:/workspace/scratch/thr_gallery',
          })}
          onLink={no}
        />,
      ),
    cancelled: na('Stopping a run changes no folder.'),
    offline: na('The list is the one Core last sent; a change reports its own error.'),
    private: na(
      'A private notebook shows the same list; its folders are refused for any other notebook by Core.',
    ),
    noKey: na('Reach needs no model or key.'),
    overBudget: na('Reach does not spend.'),
    modelUnavailable: na('Reach needs no model.'),

    // An offer made from the person's own message.
    card: () => frame(<LinkCard offer={offer({})} onAnswer={noop} />),
    cardWrite: () =>
      frame(
        <LinkCard
          offer={offer({
            mode: 'write',
            how: 'ask_write',
            reason: 'You asked to change files in billing-service.',
            label: 'billing-service',
          })}
          onAnswer={noop}
        />,
      ),
    // A tool could not reach a folder the person already has: one tap to fix.
    blocked: () =>
      frame(
        <LinkCard
          offer={offer({ origin: 'blocked', reason: 'A tool needed payments-api.' })}
          onAnswer={noop}
        />,
      ),
    noProject: () => frame(<FoldersBody data={data({ main: null })} onLink={no} />),
    many: () =>
      frame(
        <FoldersBody
          data={data({
            linked: [
              link('payments-api', 'read'),
              link('billing-service-with-a-very-long-folder-name-that-keeps-going', 'read', 'code'),
              link('shared-lib', 'write', 'manual'),
              link('docs-site', 'read', 'drag'),
              link('infrastructure-and-deployment-scripts', 'read', 'claude_code'),
            ],
            offers: [
              offer({ id: 'ofr_2', label: 'design-system', reason: 'Your project points at design-system.' }),
            ],
          })}
          onLink={no}
        />,
      ),
  },
});
