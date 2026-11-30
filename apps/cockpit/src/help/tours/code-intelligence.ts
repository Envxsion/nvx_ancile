/**
 * ------------------------------------------------------------------
 *  Title    |  Tour: Code intelligence for agents
 *  Ref      |  H5a (spec H5a) · CD1a, CD1b
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Language servers and ast-grep in Settings, and what they give an agent.
 *  How      |  One guided walk, as data. help/tours.ts collects it;
 *           |  the engine (TourOverlay) runs it. test/tours.test.ts
 *           |  checks every target is drawn by the screen the step is
 *           |  on; the What is new page (help/whatsNew.ts) lists it.
 * ------------------------------------------------------------------
 */

import type { Tour } from '../tourTypes';

export const codeIntelligence: Tour = {
  id: 'code-intelligence',
  title: 'Code intelligence for agents',
  minutes: 2,
  start: { route: '/settings/$group', exact: '/settings/extensions', hash: 'codeServers' },
  steps: [
    {
      target: 'setting:extensions.codeServers',
      title: 'Language servers, when you turn them on',
      body: 'TypeScript, Python, Rust and Go. Each is fetched only when you turn it on, checked against a pinned hash and run on this computer. One already on this computer is used as it is.',
      placement: 'bottom',
    },
    {
      target: 'setting:extensions.codeServers',
      title: 'What an agent can then do',
      body: 'Find a definition, the uses of a name, a type or an error without reading whole files, and rename safely. ast-grep searches and rewrites code by its shape. Every edit still goes through the permission gate.',
      placement: 'bottom',
    },
    {
      title: 'Only inside the project folder',
      body: 'An agent can look only at files inside the notebook’s project folder. After the lab edits a file, that file’s new errors are handed back with the next step, a few at a time.',
    },
  ],
};
