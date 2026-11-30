/**
 * ------------------------------------------------------------------
 *  Title    |  Contract: an engine card
 *  Ref      |  UR3 · EH1b (spec EH1b §6) · EH1a
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What an engine's card in Settings › Models declares:
 *           |  every place an engine can stand (its maker's verdict,
 *           |  its pin, installed or not, signed in or out, signing in
 *           |  in the terminal, used), so the gallery holds the card to
 *           |  each.
 *  How      |  Its own file. The story `engines.cards` draws every
 *           |  state listed here, and the check fails for any it omits.
 *  Note     |  The card claims no attention: it never pulses or
 *           |  glows. A sign-in waiting in the terminal is the
 *           |  terminal's to show.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const engineCard = defineContract({
  id: 'engines.cards',
  name: 'Engine card',
  help: 'An agent program you already use, driven by NVX Ancile: its maker’s words, its pinned version and its sign-in.',
  intent: {
    intent: 'write',
    layer: 2,
    note: 'A card in Settings, Models, Accounts and plans. One primary action at a time.',
  },
  sizes: {
    fine: { min: [320, 160], ideal: '560 wide, as tall as it needs' },
    touch: { min: [360, 200], ideal: 'the full width of the settings page' },
  },
  givesWay: {
    order: ['Details (stays closed)', 'the maker’s name beside the title', 'the usage line (to its hover)'],
    never: ['the state word', 'the maker’s words before Use anyway', 'the one primary action'],
  },
  states: {
    shared: ['loading', 'partial'],
    own: [
      'ready',
      'allowed',
      'conditions',
      'terms-unclear',
      'against-terms',
      'not-tested-yet',
      'not-installed',
      'installed-by-maker',
      'wrong-version',
      'needs-newer-node',
      'signed-out',
      'signing-in-in-terminal',
      'sign-in-closed',
      'used',
      'model-unavailable',
      'sign-in-in-terminal',
      'against-terms-second-step',
      // EH1c: a native adapter's own report of the plan's allowance (Codex's app-server).
      'allowance-reported',
      // EH1d: who decides, the engine's own rules and hooks (names on hover), its sandbox, where it keeps its threads
      // and the models it lists, inside Details.
      'own-rules-listed',
      // EH1d: a fallback runs (the codex-acp bridge, Copilot over ACP): the line says so.
      'fallback-in-use',
      // EH1d: Codex's own sign-in by code on another device: the page and the code.
      'sign-in-code',
      // EH1f: Copilot's SDK runtime is fetched inside NVX Ancile: the size before fetching, the bytes while it runs,
      // how a failure reads, and where it is stored (with Remove) once it is. Until then Copilot runs over ACP.
      'runtime-to-fetch',
      'runtime-fetching',
      'runtime-failed',
      'runtime-stored',
      // EH1f: an MCP server the engine still has on, listed by name in Details with what to do.
      'servers-left-on',
      // GH1d: "Use my stored key for this tool": off (the default, in Details), chosen (one quiet line on the card),
      // the chosen key no longer saved, and no key that fits saved yet.
      'stored-key-off',
      'stored-key-chosen',
      'stored-key-missing',
      'stored-key-none-saved',
      // GH1f: the same for an engine that uses several providers (goose, OpenCode): any saved key, more than one. None
      // ticked (the default, in Details), one, several (with goose's provider named) and a ticked key no longer saved.
      'stored-keys-none',
      'stored-keys-one',
      'stored-keys-several',
      'stored-keys-missing',
    ],
  },
  signals: { emits: 'None', uses: ['privacy'], proposed: 'None' },
  attention: {
    class: 'other',
    claims: 'Nothing: a card never pulses or glows. A sign-in running in the terminal is shown by its tab.',
  },
  motion: ['respond', 'arrive'],
  actions: 'None',
  settings: [{ row: 'models.engines', views: ['page'] }],
  privacy: {
    private:
      'Nothing on the card changes; a private notebook never reaches an engine, and the picker says so.',
    proAdds: 'Routing across engines by allowance left, quality and price (a hook today).',
  },
  devices: {
    tablet: 'Full-width cards in the settings sheet.',
    touch: 'Every button at least 44 px high with large targets on.',
    pen: 'None',
  },
  material: {
    rest: 'A raised slab separated by a hairline and a surface tint; no cast.',
    motion: 'By Night its rim brightens on hover; the sign-in spinner turns while a sign-in runs.',
    performance: 'A flat slab and a hairline; the spinner holds still.',
  },
  gallery: {
    story: 'engines.cards',
    widths: [360, 560, 900],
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
      {
        item: 'error',
        reason:
          'The story marks it not applicable: a failed read is the shared LoadFailed, drawn and checked in the state kit; this group adds nothing to it.',
      },
      {
        item: 'empty',
        reason:
          'The story marks it not applicable: the catalogue always lists the engines NVX Ancile knows; a list with none is not a state Core sends.',
      },
    ],
  },
  showcase: {
    name: 'Engines you already pay for',
    what: 'Copilot, Codex, Gemini CLI and more, each through its maker’s own program and sign-in.',
    how: 'Every file, command and request they make passes NVX Ancile’s gate.',
  },
});
