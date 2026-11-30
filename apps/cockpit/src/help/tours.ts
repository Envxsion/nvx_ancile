/**
 * ------------------------------------------------------------------
 *  Title    |  Tours
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Short guided walks over the real screen. Each step
 *           |  lights one control and says what it is for; where it
 *           |  can, it waits for you to use it rather than for "Next",
 *           |  because doing is how a shortcut sticks. One file a tour,
 *           |  in tours/; this file only collects them.
 *  How      |  A step points at [data-tour="…"]. `waitFor` names a
 *           |  window event the app dispatches when the real action
 *           |  happens (tourEvent()); Next is always there too.
 *           |  Every tour declares where it starts (`start`) and a
 *           |  step may move on (`at`); the overlay takes you there
 *           |  and waits for the target before it shows the step
 *           |  (tourPlace.ts). test/tours.test.ts checks every route
 *           |  exists and every target is drawn by that route.
 * ------------------------------------------------------------------
 */

import { approve } from './tours/approve';
import { branching } from './tours/branching';
import { cite } from './tours/cite';
import { codeIntelligence } from './tours/code-intelligence';
import { decisions } from './tours/decisions';
import { diagrams } from './tours/diagrams';
import { factCheck } from './tours/fact-check';
import { firstRun } from './tours/first-run';
import { firstThread } from './tours/first-thread';
import { flowLab } from './tours/flow-lab';
import { flows } from './tours/flows';
import { freeModels } from './tours/free-models';
import { handoffPacks } from './tours/handoff-packs';
import { keyboard } from './tours/keyboard';
import { keystoneAnswers } from './tours/keystone-answers';
import { labComposer } from './tours/lab-composer';
import { memory } from './tours/memory';
import { notebook } from './tours/notebook';
import { notesFiles } from './tours/notes-files';
import { panes } from './tours/panes';
import { privateNotebooks } from './tours/private-notebooks';
import { promptsPersonas } from './tours/prompts-personas';
import { repoWorkspace } from './tours/repo-workspace';
import { surfaces } from './tours/surfaces';
import { whatsNew } from './tours/whats-new';
import { whyContext } from './tours/why-context';
import type { Tour } from './tourTypes';

export type { Tour, TourEvent, TourNeed, TourPlace, TourStep } from './tourTypes';

export const TOURS: Record<string, Tour> = {
  'first-thread': firstThread,
  'first-run': firstRun,
  notebook,
  cite,
  approve,
  branching,
  keyboard,
  flows,
  'flow-lab': flowLab,
  'whats-new': whatsNew,
  decisions,
  'private-notebooks': privateNotebooks,
  'fact-check': factCheck,
  memory,
  // H5a: one tour for each main feature of 0.2.0 (the What is new page lists them, help/whatsNew.ts).
  'notes-files': notesFiles,
  'repo-workspace': repoWorkspace,
  'keystone-answers': keystoneAnswers,
  diagrams,
  'code-intelligence': codeIntelligence,
  'lab-composer': labComposer,
  'prompts-personas': promptsPersonas,
  'handoff-packs': handoffPacks,
  'free-models': freeModels,
  'why-context': whyContext,
  // ST1 (25 Nov): the cards a model shows, and the panes, windows and agents board.
  surfaces,
  panes,
};
