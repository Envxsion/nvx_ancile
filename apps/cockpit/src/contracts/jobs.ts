/**
 * ------------------------------------------------------------------
 *  Title    |  Contracts: Background jobs
 *  Ref      |  UR3 · SK1 §6 · routes/settings/JobModel.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the six background-job rows in Settings › Models
 *           |  declare: the choice, what Automatic is picking and why,
 *           |  and the states a choice can be in.
 *  How      |  The story `settings.jobs` draws every state listed
 *           |  here; the gallery fails for any it omits.
 *  Note     |  The rows are views of the registry's `models.job.*`
 *           |  rows; nothing here is a second home for the setting.
 * ------------------------------------------------------------------
 */

import { defineContract } from './define';

export const settingsJobs = defineContract({
  id: 'settings.jobs',
  checklist: {
    exempt: [
      { item: 'rest', reason: 'TODO(phase-5): draw and declare the rest state (found when DX5 met SK1).' },
      { item: 'hover', reason: 'TODO(phase-5): draw and declare the hover state (found when DX5 met SK1).' },
      { item: 'press', reason: 'TODO(phase-5): draw and declare the press state (found when DX5 met SK1).' },
      { item: 'focus', reason: 'TODO(phase-5): draw and declare the focus state (found when DX5 met SK1).' },
      {
        item: 'disabled',
        reason: 'TODO(phase-5): draw and declare the disabled state (found when DX5 met SK1).',
      },
      {
        item: 'drawn:noKey',
        reason: 'The story draws this variant under its story key; it is the declared no-key state.',
      },
      {
        item: 'drawn:modelUnavailable',
        reason:
          'The story draws this variant under its story key; it is the declared model-unavailable state.',
      },
    ],
  },
  name: 'Background jobs',
  help: 'The model or tier each background job uses, what Automatic is picking now and why, and where to change it.',
  intent: {
    intent: 'write',
    layer: 2,
    note: 'Five rows in Settings › Models, in a section folded for a new user.',
  },
  sizes: {
    fine: { min: [320, 880], ideal: 'the settings column, about 720 wide' },
    touch: { min: [360, 880], ideal: 'the full width' },
  },
  givesWay: {
    order: [
      'the evidence line under the pick is dropped',
      'the select narrows to the width of the column',
      'the sentence under the select wraps',
    ],
    never: ['the job’s name', 'the select', 'the sentence saying which model it uses now'],
  },
  states: {
    shared: ['loading', 'empty', 'error', 'core-away', 'private-notebook', 'hard-text'],
    own: ['evidence', 'chosen', 'fell-back', 'no-model', 'locked'],
  },
  signals: { emits: 'None', uses: ['setting.changed'], proposed: 'None' },
  attention: { class: 'None', claims: 'None: a settings row claims nothing.' },
  motion: ['respond', 'acknowledge'],
  actions: 'None',
  settings: [
    { row: 'models.job.factcheck', views: ['page'] },
    { row: 'models.job.titles', views: ['page'] },
    { row: 'models.job.memory', views: ['page'] },
    { row: 'models.job.triage', views: ['page'] },
    { row: 'models.job.web', views: ['page'] },
  ],
  privacy: {
    private:
      'A private notebook keeps to models and routes on this computer whatever is chosen here; the row says nothing more.',
    proAdds: 'None. TODO(phase-6): a team policy can fix a job’s model, and the row then shows who set it.',
  },
  devices: {
    tablet: 'The same rows.',
    touch: 'The select is 44 px high with large targets on.',
    pen: 'None',
  },
  material: {
    rest: 'A hairline row on the settings surface; the sentence under the select in the quiet ink, the evidence line smaller.',
    motion: 'The row gives its usual small tick when a choice is saved.',
    performance: 'The same, without the tick’s movement.',
  },
  gallery: {
    story: 'settings.jobs',
    widths: [360, 640, 1024],
    worlds: ['day', 'night'],
    inputs: ['fine', 'touch'],
  },
  showcase: {
    name: 'A model for every job',
    what: 'Fact checks, titles, memory and lookups each show the model they use and let you choose.',
    how: 'Automatic follows the tier and says why; a choice that cannot be followed never stops the job.',
  },
});
