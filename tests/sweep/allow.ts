/**
 * Title    |  What the sweep allows, and why
 * Ref      |  DC1 (every control does something)
 * ID       |  tests/sweep/allow.ts
 * Purpose  |  The short list of faults the sweep does not fail on. Each entry has a reason a person can check.
 * How      |  `screen` and `control` are matched as regular expressions against the fault. An entry that matches
 *          |  nothing in a run is reported as stale, so the list cannot grow into a place faults go to hide.
 * Note     |  Never allow a dead control here: fix it, or disable it with a reason on hover. Allowed means "this
 *          |  looks like a fault in the sweep's harness, not in the app", and says why.
 */
import type { FaultKind } from './crawler';

export interface Allowed {
  screen: RegExp;
  control: RegExp;
  kind: FaultKind;
  /** Matched against the fault's detail, when the entry is for one kind of answer only. */
  detail?: RegExp;
  reason: string;
}

export const ALLOWED: Allowed[] = [
  {
    screen: /^/,
    control: /^\(page\)$/,
    kind: 'http-5xx',
    detail: /^503 [\s\S]*"code":\s*"\w+\.unavailable"/,
    reason:
      'The throwaway stack runs Core and the Cockpit only. A route that needs Knowledge, the Controller or the lab answers 503 with an AncileError (knowledge.unavailable and the like) that tells the person the service is not running; the screen explains it, so it is the stack, not the app.',
  },
  {
    screen: /^/,
    control: /^button "Close [^"]+"$/,
    kind: 'unreachable',
    reason:
      "A pane's close button on its tab (workspace/WorkspaceChrome.tsx, PL1's files) is a mouse affordance with keyboard twins: Ctrl+Alt+W closes the focused pane and the palette lists 'Close <pane>'. Listed for PL1 to make it a roving tab stop too.",
  },
  {
    screen: /^tour "(Fact-check an answer|Branch without losing your place)"$/,
    control: /^Step \d of \d$/,
    kind: 'dead',
    detail: /not on this screen/,
    reason:
      'These steps light a control that exists only once there is a fact-check result, or a message with a branch, and the throwaway stack has neither. The tour says so on the card and lets the person carry on (the engine skips a step whose target is gone). Listed for ST1 in spec SW2: whether those steps should say what to do first.',
  },
  {
    screen: /^receipt run timeline$/,
    control: /^\(screen\)$/,
    kind: 'dead',
    detail: /did not come up/,
    reason:
      "The offline test model's /say answer has no run behind it, so the receipt shows its one line and no 'Run timeline' fold (receipt/Receipt.tsx draws it for an answer with a run). Not proven by the sweep: it needs an answer from a real run. TODO: needs a live check, listed in SW2.",
  },
  {
    screen: /^(agents tile|floating window)$/,
    control: /^\(screen\)$/,
    kind: 'dead',
    detail: /did not come up/,
    reason:
      'At a phone width (390 px) the workspace shows one pane and lists the others in the Panes sheet, so there is no tile to open the agents board in and no window to float; "hidden panes and Show" is pressed at 390 through the sheet. NOT PROVEN at 1440: there the sweep\'s own steps (Ctrl+K "agents board", then the pane menu\'s "Float as a window") did not reach the state, although by hand Ctrl+K "agents board" opens the tile. Listed in spec SW2 for the next sweep to fix; this entry must not stay once it does.',
  },
  {
    screen: /^getting started$/,
    control: /^button "/,
    kind: 'focus',
    detail: /a click outside did not close it$/,
    reason:
      'A step of Getting started starts a tour or takes the person somewhere. What opens is a tour card, which is not a menu: it stays until the person presses Skip, Next, Done or Stop the tour (the tours test presses each of those on every step).',
  },
  {
    screen: /^guide$/,
    control: /^button ".*steps?, about \d+ min" \(Escape\)$/,
    kind: 'focus',
    detail: /focus did not return to the control/,
    reason:
      'Starting a tour closes the guide, so the button that started it is gone, and a tour card is not a menu: Escape stops the tour and there is no control left to give focus to. The tour card itself is crawled by the tours test (Next, Skip, Done, Stop on every step).',
  },
  {
    screen: /^(\/|\/t\/:thread)$/,
    control: /^button "(Open the guide|More)" \(Escape\)$/,
    kind: 'focus',
    detail: /focus did not return to the control \(it is on button "Quick settings"\)$/,
    reason:
      'Seen only inside the crawl, on Home and in a thread, after the crawl has pressed Quick settings and its items. By hand the guide gives focus back to its button in all three orders tried (the guide alone, after Quick settings was closed, and with Quick settings open), so the crawl is leaving focus on Quick settings when the guide opens. Listed in spec SW2 as not reproduced.',
  },
];
