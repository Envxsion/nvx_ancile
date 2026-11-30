/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: the terminal
 *  Ref      |  UR3 · row WS2
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the terminal tile declares, written before the
 *           |  tile so the build holds it to this.
 *  How      |  Its own file, so WS2's code is untouched. The story
 *           |  `terminal.tile` draws every state listed here, and the
 *           |  check fails for any it omits.
 *  Note     |  Names marked proposed are the ones WS2 adds to the
 *           |  action and settings registries.
 *           |  Designed but not built, so not declared:
 *           |  TODO(phase-5): `search-in-output`, the tile has no
 *           |  search yet (the terminal-search action stays proposed).
 *           |  `private-notebook` is not a state of this tile: nothing
 *           |  changes on screen, and `privacy.private` below says
 *           |  what does. The widest width is 1280, not the
 *           |  study's 1440: the gallery window is 1400 wide, and a
 *           |  1440 cell makes the page scroll sideways.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const terminal = defineContract({
  id: 'terminal.tile',
  name: 'Terminal',
  help: "A shell in this notebook's project folder, with each agent's commands in a tab of their own.",
  intent: {
    intent: 'write',
    layer: 2,
    note: "Write in your shell, watch in agents' tabs. Docks at the bottom by rule.",
  },
  sizes: {
    fine: { min: [320, 160], ideal: 'the full width × 280' },
    touch: { min: [360, 200], ideal: 'the full width × 280' },
  },
  givesWay: {
    order: [
      'tab labels (to glyphs with titles)',
      'the folder path',
      'the tab strip (into a "Tabs" menu)',
      "the gutter's meta (on hover only)",
    ],
    never: ['the prompt', "the running command's Stop", "an agent tab's lock"],
  },
  states: {
    shared: ['rest', 'focus', 'core-away', 'loading', 'error', 'empty', 'partial', 'touch', 'pen'],
    own: [
      'running',
      'long-running-server',
      'exit-0',
      'exit-non-zero',
      'agent-tab-running',
      'agent-asking-to-type',
      'folder-missing',
      'shell-failed-to-start',
      'a-lot-of-output',
      'ansi-art',
      'selection',
      // EH1b: what a tab's program says about itself (OSC 7501), and an engine's sign-in tab.
      'agent-working',
      'agent-blocked',
      'agent-done',
      'agent-error',
      'agent-idle',
      'sign-in-tab',
      // TS3: a tab that came back after a restart, and how the last command an agent ran in a tab ended.
      'restored',
      'restored-folder-missing',
      'result-passed',
      'result-failed',
      'result-running',
      'result-needs-input',
      'result-many-errors',
      'helper-missing',
      'shell-exited',
      'exit0',
      'sign-in-tab-ended',
      'tablet',
    ],
  },
  signals: {
    emits: ['terminal.command.started', 'terminal.command.ended', 'terminal.agent.state'],
    uses: ['project_folder.changed', 'run.updated', 'approval.requested'],
    proposed: 'None',
  },
  attention: {
    class: 'live',
    claims:
      "Live work while a watched command runs (the tab's lamp); safety only through the gate when an agent asks to type; a failed command marks its pendant and claims nothing more. A program that says it waits on you claims waiting on you (an amber notch, one pulse); one that says it is working joins the bar's agents line.",
  },
  motion: ['stream', 'arrive', 'alert', 'lift'],
  actions: [
    { id: 'terminal-new-tab', where: ['menu', 'key'], proposed: true },
    { id: 'terminal-split', where: ['menu', 'key'], proposed: true },
    { id: 'terminal-clear', where: ['menu', 'key'], proposed: true },
    { id: 'terminal-copy', where: ['menu', 'key'], proposed: true },
    { id: 'terminal-paste', where: ['menu', 'key'], proposed: true },
    { id: 'terminal-search', where: ['menu', 'key'], proposed: true },
    { id: 'terminal-stop-command', where: ['now', 'menu', 'key', 'keystone'], proposed: true },
    { id: 'terminal-open-folder', where: ['menu', 'keystone'], proposed: true },
    { id: 'terminal-let-agent-type', where: ['menu'], proposed: true },
    { id: 'terminal-save-output-as-source', where: ['menu', 'keystone'], proposed: true },
    { id: 'terminal-open-full-output', where: ['menu'], proposed: true },
  ],
  settings: [
    { row: 'terminal.shell', views: ['page', 'tile-back', 'keystone'], proposed: true },
    { row: 'terminal.fontSize', views: ['page', 'tile-back', 'keystone'], proposed: true },
    { row: 'terminal.linesKept', views: ['page', 'tile-back', 'keystone'], proposed: true },
    { row: 'terminal.agentsMayType', views: ['page', 'tile-back', 'keystone'], proposed: true },
    { row: 'terminal.bell', views: ['page', 'tile-back', 'keystone'], proposed: true },
  ],
  privacy: {
    private: 'In a private notebook, what an agent reads from the terminal stays on this computer.',
    proAdds: 'None',
  },
  devices: {
    tablet: 'Slides up from a bottom grabber.',
    touch: 'A key row above the touch keyboard.',
    pen: 'Selects output.',
  },
  material: {
    rest: "By Night dark stone one step deeper than other tiles, by Day pale plaster with ink text; the caret a steady ember by Night and a pigment mark by Day (from the code colours, not the brand's). At rest: the gutter's pendants.",
    motion: 'Running ink.',
    performance: "No light at the ink's tip; pendants stay.",
  },
  gallery: {
    story: 'terminal.tile',
    widths: [360, 560, 900, 1280],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch', 'pen'],
  },
  checklist: {
    exempt: [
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
        item: 'disabled',
        reason: 'TODO(phase-6): the story does not draw a disabled look yet; draw it, then declare it.',
      },
    ],
  },
  showcase: {
    name: 'A terminal agents can use',
    what: 'Your shell, plus a tab for every command an agent runs.',
    how: 'Agents read the output, and type only when you say they may.',
  },
});
