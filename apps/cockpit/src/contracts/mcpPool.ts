/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: the MCP list and the shared pool
 *  Ref      |  UR3 · EH1e, MC4 (spec EH1e §6)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the MCP servers list in Settings declares: the lean
 *           |  view (connected or used servers), "Show all (N)", the
 *           |  servers found in other apps, the consent to move secret
 *           |  values, and the advisory line for an npx or uvx package.
 *  How      |  The story `ops.mcp-pool` draws every state listed here;
 *           |  the gallery fails for any it omits.
 *  Note     |  The list claims no attention. A server that failed to
 *           |  connect is the server card's to say, not this contract's.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const mcpPool = defineContract({
  id: 'ops.mcp-pool',
  name: 'MCP servers list',
  help: 'The servers NVX Ancile runs for every model and engine: the ones in use first, the rest behind Show all, and servers found in other apps.',
  intent: {
    intent: 'write',
    layer: 2,
    note: 'A section in Settings, Extensions and automations. One primary action at a time.',
  },
  sizes: {
    fine: { min: [320, 120], ideal: '640 wide, as tall as it needs' },
    touch: { min: [360, 160], ideal: 'the full width of the settings page' },
  },
  givesWay: {
    order: [
      'the app and tool count on a found server',
      'the command line under a server (to its hover)',
      'the last-used time',
    ],
    never: ['the server name', 'the status', 'Show all (N)', 'the consent box'],
  },
  states: {
    shared: ['loading', 'empty', 'error', 'partial', 'hard-text'],
    own: [
      'lean',
      'show-all',
      'nothing-hidden',
      'detected',
      'consent-needed',
      'advisory-warning',
      'advisory-not-checked',
      'env-refused',
    ],
  },
  signals: { emits: 'None', uses: ['mcp.server_changed'], proposed: 'None' },
  attention: {
    class: 'other',
    claims: 'Nothing: the list never pulses or glows. A failed server says so on its own card.',
  },
  motion: ['respond', 'arrive'],
  actions: 'None',
  settings: 'None',
  privacy: {
    private:
      'Nothing on the list changes; the gate decides each call from a private notebook. The advisory check sends a package name and version only.',
    proAdds: 'None. TODO(phase-6): a team policy can list the servers a team may use.',
  },
  devices: {
    tablet: 'The same list, full width.',
    touch: 'Every button at least 44 px high with large targets on; the consent box has a 44 px label.',
    pen: 'None',
  },
  material: {
    rest: 'Hairline cards on the settings surface; no shadow. The advisory line is a tinted strip inside the card.',
    motion: 'A server card arrives with the usual small rise; Show all opens the rest the same way.',
    performance: 'The same, without the rise.',
  },
  gallery: {
    story: 'ops.mcp-pool',
    widths: [360, 640, 1024],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  checklist: {
    exempt: [
      {
        item: 'rest',
        reason: 'It rests in one of the states it declares; it has no separate neutral state.',
      },
      {
        item: 'hover',
        reason: 'Its buttons are Aperture’s, whose hover, press and focus are drawn by aperture.materials.',
      },
      {
        item: 'press',
        reason: 'Its buttons are Aperture’s, whose hover, press and focus are drawn by aperture.materials.',
      },
      {
        item: 'focus',
        reason: 'Its buttons are Aperture’s, whose hover, press and focus are drawn by aperture.materials.',
      },
      {
        item: 'disabled',
        reason: 'TODO(phase-6): the story does not draw a disabled look yet; draw it, then declare it.',
      },
    ],
  },
  showcase: {
    name: 'One pool of tools',
    what: 'A server you set up in Codex, Copilot or Cursor can run once in NVX Ancile and serve every model and engine.',
    how: 'Every call passes the gate, and secrets move only when you agree.',
  },
});
