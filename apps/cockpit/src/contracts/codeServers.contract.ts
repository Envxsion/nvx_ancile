/**
 * ------------------------------------------------------------------
 *  Title    |  Contracts: Code intelligence (language servers)
 *  Ref      |  UR3 · CD1a · codeintel/CodeServers.tsx · contracts/
 *           |  codeintel.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the Settings card for language servers declares,
 *           |  written before the component: one row per server, and ast-grep
 *           |  (TypeScript, Python, Rust, Go; CD1b: ast-grep) with its state (off,
 *           |  installing, starting, ready, crashed), how big the
 *           |  fetch is, whether one was found on this computer, and
 *           |  Turn on or Turn off.
 *  How      |  The story `codeintel.servers` draws every state listed
 *           |  here; the gallery fails for any it omits.
 *  Note     |  `code.servers.changed` is proposed: today the card
 *           |  reads on open and every 2 s while a server is being
 *           |  fetched or started. TODO(phase-5): subscribe instead.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export default defineContract({
  id: 'codeintel.servers',
  name: 'Code intelligence servers',
  help: 'The language servers agents use to find a definition, the uses of a name, a type or an error without reading whole files. Each is fetched only when you turn it on.',
  intent: {
    intent: 'write',
    layer: 1,
    note: 'A card in Settings › Extensions and automations.',
  },
  sizes: {
    fine: { min: [320, 480], ideal: 'the settings column, about 720 wide' },
    touch: { min: [360, 520], ideal: 'the full width' },
  },
  givesWay: {
    order: ['the size and the version fold into the row’s second line', 'the languages wrap under the name'],
    never: ['the server’s name', 'its state', 'Turn on and Turn off'],
  },
  states: {
    shared: ['loading', 'error', 'core-away', 'hard-text'],
    own: ['off', 'found-on-this-computer', 'installing', 'starting', 'ready', 'crashed', 'install-failed'],
  },
  signals: { emits: 'None', uses: ['code.servers.changed'], proposed: ['code.servers.changed'] },
  attention: { class: 'None', claims: 'None: a settings card claims nothing.' },
  motion: ['respond', 'acknowledge'],
  actions: 'None',
  settings: [{ row: 'extensions.codeServers', views: ['page'] }],
  privacy: {
    private:
      'Language servers run on this computer and read only the notebook’s project folder; nothing is sent anywhere.',
    proAdds: 'None',
  },
  devices: {
    tablet: 'The same rows.',
    touch: 'Turn on, Turn off and Try again at 44 px.',
    pen: 'None',
  },
  material: {
    rest: 'Hairline rows on the settings surface; a thin ink meter under a server being fetched.',
    motion: 'A press responds, then the row settles into its new state.',
    performance: 'The same, without the settle.',
  },
  gallery: {
    story: 'codeintel.servers',
    widths: [360, 640, 1024],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  checklist: {
    exempt: [
      {
        item: 'empty',
        reason: 'The four servers and ast-grep are always listed, so there is no empty list to draw.',
      },
      {
        item: 'rest',
        reason: 'It rests in one of the states it declares; it has no separate neutral state.',
      },
      {
        item: 'hover',
        reason:
          "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.",
      },
      {
        item: 'press',
        reason:
          "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.",
      },
      {
        item: 'focus',
        reason:
          "Its controls are Aperture's, whose hover, press and focus are drawn by aperture.materials; this component adds no look of its own to them.",
      },
      {
        item: 'disabled',
        reason: 'TODO(phase-6): the story does not draw a disabled look yet; draw it, then declare it.',
      },
    ],
  },
  showcase: {
    name: 'Agents that read less',
    what: 'Language servers let an agent open one function instead of a whole file.',
    how: 'Fetched only when you turn one on, pinned and checked, and run on this computer.',
  },
});
