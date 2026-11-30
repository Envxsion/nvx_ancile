/**
 * ------------------------------------------------------------------
 *  Title    |  Contracts: the search look, and Search the web
 *  Ref      |  UR3 · WB2a · DX1 (Search) · search/SearchLook.tsx,
 *           |  search/SearchSettings.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What a web search declares in a thread (a light along a
 *           |  faint line while it searches; each result lands with a
 *           |  quiet mark of where it came from) and what the Settings
 *           |  panel declares, written before the components.
 *  How      |  The stories `search.look` and `search.settings` draw
 *           |  every state listed here; the gallery fails for any they
 *           |  omit.
 *  Note     |  The engine bus topics (search.engine.rested and
 *           |  search.engine.back) are events Core sends; the look
 *           |  reads the reply, so it uses none of them yet.
 *           |  TODO(phase-5): the Health › Activity list subscribes.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const searchLook = defineContract({
  id: 'search.look',
  name: 'Web search in a thread',
  help: 'A search across many sources at once: each result says where it came from.',
  intent: {
    intent: 'watch',
    layer: 2,
    note: 'Inside a web_search step on layer 2, under the step’s own header.',
  },
  sizes: {
    fine: { min: [280, 320], ideal: 'the thread column, about 640 wide' },
    touch: { min: [320, 360], ideal: 'the full width of the thread' },
  },
  givesWay: {
    order: ['a result’s date', 'a result’s site', 'snippets wrap onto more lines'],
    never: ['a result’s title and link', 'the mark of where it came from', 'the note on how many answered'],
  },
  states: {
    shared: [
      'loading',
      'empty',
      'partial',
      'error',
      'core-away',
      'private-notebook',
      'a-lot-of-data',
      'hard-text',
    ],
    own: ['searching', 'results', 'answer-card', 'rested-engine', 'shown-first'],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: {
    class: 'live',
    claims: 'Live work while searching: the light on its line, nothing else. Results claim nothing.',
  },
  motion: ['think', 'arrive'],
  actions: 'None',
  settings: [{ row: 'privacy.search', views: ['page'] }],
  privacy: {
    private: 'A private notebook never searches from chat: the step says the web was not searched.',
    proAdds: 'None',
  },
  devices: {
    tablet: 'The same list; titles wrap.',
    touch: 'Each title is a full-width target.',
    pen: 'None',
  },
  material: {
    rest: 'Results hang from a hairline, each with a small inked ring naming its source.',
    motion:
      'A point of light runs along a faint line; results arrive four beats apart, then the rest at once.',
    performance: 'The point of light without its glow; results at once.',
  },
  gallery: {
    story: 'search.look',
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
    name: 'Search of its own',
    what: 'Many sources at once, merged and ranked by what held up for you.',
    how: 'Reference, papers and code need no key; only the query leaves.',
  },
});

export const searchSettings = defineContract({
  id: 'search.settings',
  name: 'Search the web',
  help: 'The sources NVX Ancile searches, your keys and your SearXNG, and what leaves with a search.',
  intent: {
    intent: 'write',
    layer: 1,
    note: 'A panel in Settings › Privacy and permissions.',
  },
  sizes: {
    fine: { min: [340, 900], ideal: 'the settings column, about 720 wide' },
    touch: { min: [360, 960], ideal: 'the full width' },
  },
  givesWay: {
    order: ['a source’s state words wrap under its name', 'address fields stack their button below'],
    never: ['each source’s switch', 'its name'],
  },
  states: {
    shared: ['loading', 'error', 'core-away', 'private-notebook'],
    own: ['sources', 'rested-source', 'key-needed', 'from-environment', 'no-key'],
  },
  signals: { emits: 'None', uses: 'None', proposed: 'None' },
  attention: { class: 'None', claims: 'None: a settings panel claims nothing.' },
  motion: ['respond'],
  actions: 'None',
  settings: [
    { row: 'privacy.search', views: ['page'] },
    { row: 'privacy.searchEngines', views: ['page'] },
    { row: 'privacy.searchKeys', views: ['page'] },
    { row: 'privacy.searchSearxng', views: ['page'] },
    { row: 'privacy.searchProxy', views: ['page'] },
    { row: 'privacy.searchContact', views: ['page'] },
    { row: 'privacy.searchShow', views: ['page'] },
  ],
  privacy: {
    private: 'Says that a private notebook never searches the web from chat or flows.',
    proAdds: 'None. TODO(phase-6): Pro’s routing across paid sources joins this panel.',
  },
  devices: {
    tablet: 'The same rows.',
    touch: 'Switches and buttons at 44 px.',
    pen: 'None',
  },
  material: {
    rest: 'Hairline rows on the settings surface; a resting source’s words in amber.',
    motion: 'Switches respond; nothing else moves.',
    performance: 'The same.',
  },
  gallery: {
    story: 'search.settings',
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
        item: 'empty',
        reason:
          'The story marks it not applicable: every install has the built-in sources, so the list is never empty.',
      },
    ],
  },
  showcase: {
    name: 'Free first, honest always',
    what: 'Every source, its terms and its health, in one place.',
    how: 'It says who it is on every request, and rests a source that asks.',
  },
});
