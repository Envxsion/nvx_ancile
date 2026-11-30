# Motion

NVX Ancile moves by **intent**. A feature says what a movement means ("something new appears") and never picks a spring, a duration or a curve. Each world turns the intent into its own motion, Reduced motion and Still turn it into something that does not move, and the fidelity mode decides how richly it is drawn. Nothing about meaning or layout changes between them.

The code is in `packages/aperture/src/motion/` and is exported from `@nvx/aperture`. The direction it follows is DX1 section 09 (Motion), with 04 (Two worlds), 05 (Depth) and 10 (Fidelity). The rows are D11 and DX4.

## Pick an intent

| Intent | Use it when | Day | Night | Reduced motion | Budget (slow frames, main thread per frame) |
|---|---|---|---|---|---|
| `respond` | A press or hover is answered | Under 50 ms: the surface dips into its contact shadow | Under 50 ms: the edge brightens | Colour and edge only, no dip | 2%, 2 ms |
| `arrive` | Something new appears | Settles from slightly above, 180 to 240 ms, spring with no overshoot | Fades up with light, 220 to 300 ms | A fade of 120 ms in place | 5%, 3 ms |
| `withdraw` | Chrome is no longer needed | Lowers and fades, 140 ms | Dims out, 160 ms | A fade of 100 ms | 6%, 2 ms |
| `lift` | Drag and drop (Lift and settle) | The shadow grows; lands with a small overshoot (260 ms, damping 0.8) | The bloom grows; lands as the light settles (340 ms, damping 0.72) | Follows the pointer, lands in place | 2%, 2 ms |
| `acknowledge` | Approved, saved, sent | The seal presses down, ink spreads (280 ms) | The seal lights from its centre (340 ms) | The seal fades in | 5%, 3 ms |
| `think` | Working, no output yet | The crescent waxes a step at a time; the shadow drifts | The crescent waxes; the edge breathes | The crescent fills step by step, nothing drifts | 2%, 1.5 ms |
| `stream` | Text arriving | Running ink, no flashing cursor | Light runs ahead of the words; the newest glow, then cool | New words fade in, no glow | 2%, 3 ms |
| `handoff` | Work passes between agents or tiles | A pigment trace between the two tiles (900 ms) | A beacon travels from tile to tile (1000 ms) | The trace shows at once and fades | 3%, 2 ms |
| `transform` | The same thing changes shape | A morph, never a swap (260 ms) | A morph, light carried across (340 ms) | A short cross-fade | 5%, 3 ms |
| `alert` | Needs you, or something went wrong | Amber or red with its notch, one firm pulse | The edge flickers once, holds amber or red | The notch shows, no pulse | 5%, 2 ms |

Rules that hold for every intent:

- Only `lift` may overshoot. Day springs are stiff and well damped; Night's are looser and longer.
- Times are milliseconds, so a 60 Hz and a 180 Hz screen feel the same. Springs are described by how long they take to settle and how much they may overshoot (`springFor(ms, ratio)`), and worked out from the time since the move began.
- Only `transform` and `opacity` move. Light (glow, bloom, ink) is a layer's opacity, never an animated filter.
- Every move is interruptible: a new intent starts from where the element is on screen, at the speed it has.
- Nothing loops except work that is running (`think`, and the mark while it works).
- Nearer moves faster: pass the depth layer (`{ layer: 4 }` for a menu or popover). Arrive runs from 240 ms on the work layer to 180 ms on the raised one, by Day.
- Each look brings its own feel within 0.85 to 1.2 of the world's time: Ivory silk and Maroon silk settle longer and softer, Sandstone crisper, Chalk paper quick and dry.
- A motif never adds time to an intent; it fills the time the intent already takes.

## Where it is drawn

`readMotionContext()` reads five attributes on `<html>`: `data-theme` (the world), `data-motion` (`full`, `reduced`, or `still`), `data-fid` (`performance`, `balanced`, `beautiful`), `data-fx` (`lite` when the frame governor has turned effects down) and `data-look`.

- **Reduced motion:** nothing moves; a fade of 120 ms or less keeps the meaning.
- **Still:** only what carries meaning; an instant change or a fade under 120 ms. Nothing writes `still` yet (`TODO(phase-5): AC1`).
- **Fidelity:** Beautiful and Balanced share the same timing (Balanced draws light softer); Performance draws plainer and 15% shorter, and drops light and loops. The governor's lite step drops light and loops and never touches the timing.
- A move reads the context when it starts. If the fidelity changes mid-move, the move keeps its timing and the next one reads the new mode.

## How to use it

A Motion component (`motion/react`):

```tsx
import { useIntentTransition } from '../lib/motion';

const arrive = useIntentTransition('arrive', { layer: 4 });
const withdraw = useIntentTransition('withdraw', { layer: 4 });
<m.div initial={{ x: 24, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 24, opacity: 0, transition: withdraw }} transition={arrive} />
```

An element styled in CSS:

```ts
import { playIntent, reverseOf } from '@nvx/aperture';

const ARRIVE = { from: { scale: 0.96, opacity: 0 }, to: { scale: 1, opacity: 1 } };
playIntent(panel, 'arrive', ARRIVE, { layer: 4 });
// Esc: leave the way it came. It starts from wherever the panel is, even mid-arrival.
const h = playIntent(panel, 'withdraw', reverseOf(ARRIVE), { layer: 4, hold: true });
if (h.animating) await h.finished;
```

A CSS animation: the Cockpit writes every intent on `<html>` as `--mi-<intent>-ms`, `--mi-<intent>-ease`, `--mi-<intent>-fade-ms` and `--mi-<intent>-fade-ease`, already in the world, motion form and fidelity in force:

```css
.toast { animation: toast-in var(--mi-arrive-ms) var(--mi-arrive-ease); }
```

The two places that show the API today: the Drawer (`shell/Drawer.tsx`: the tab line is Transform, the sheet Arrives and Withdraws) and the object menu (`menus/ObjectMenu.tsx`: Arrive and Withdraw with `playIntent`).

## The helpers

| Helper | What it does |
|---|---|
| `morph(from, to)` / `planMorph(a, b)` | One element becoming another: a chip into a panel, a row into a page, a selection into a claim card. Boxes are screen coordinates, so they may sit in different panes. Very different sizes are clamped (centre to centre, one scale, never past 3x). Reduced motion: a cross-fade. |
| `staggerPlan(count)` | Lists: four rows a beat apart (40 ms by Day, 50 by Night), then everything else at once. Above 24 rows the rest are one group: no per-row springs. |
| `liftDrag(el, opts)` / `useLiftDrag(ref, opts)` | Pick up and move. Click and hold, then drag. Pointer capture; the element goes into the top layer (a manual popover, pinned where it was, its own look kept inline, a placeholder holding its place), moves by transform once per frame, and its heavy effects pause through `data-moving`. A finger must hold still first, so a swipe still scrolls. Esc, a cancelled pointer or a lost capture send it home. `onDrop` names where it lands; `onSettle` is where the layout is committed, and if the element then sits elsewhere it morphs there. Pressing it while it lands picks it up mid-flight. |
| `handoffPath(from, to, obstacles)` | The line a hand-off travels: it leaves the side facing the target (left, right, top or bottom), routes round every other tile, never crosses one (its own and the target included), and rounds its corners into curves. `at(t)` places the beacon. With no way round it says so (`routed: false`). |
| `runningInk(container)` | Answers as one running line, painted with CSS highlights (`::highlight(ink-new)`, `ink-warm`, `ink-tip` in `prefs.css`) over whatever renders the text. No frame loop: a chunk cools in steps. |
| `<NumberTicker>` | Tokens, cost, counts and meters. Rolls on the Transform spring in tabular figures; jumps in Reduced motion and Still. The Cockpit's `Ticker` is this. |
| `markMotion(state, { steps })` / `pearlRing(steps)` | The mark's live states. Working moves on Think: the ring takes up a pearl per completed step and never closes (240, 280, 320 degrees). Waiting on you moves on Alert: one pulse, then it holds, never a loop. Reduced motion: the ring holds at the length reached, at full strength. |

## Frame budgets

Each intent has a budget for the share of slow frames while it plays (slow as the governor counts it: over 1.5 frames of the display and over 20 ms) and for main-thread work per frame. The numbers are in `INTENTS[name].budget` and in `scripts/perf/budgets.json` (`motion.<intent>.*`), and a test keeps the two the same. `pnpm perf:motion` plays every intent in Chromium in both worlds, Balanced and Beautiful, and reports against them (`--enforce` fails on a breach).

## Adding an intent

1. Ask first whether an existing intent already means it. A new look of the same meaning is a change to that intent, not a new one.
2. Add the name to `INTENT_NAMES` and its entry to `INTENTS` in `motion/intents.ts`: what it means, both worlds (look, time, spring ratio or curve, travel), its Reduced motion and Still forms, the channels each fidelity mode keeps, its budget and where it is used.
3. Add its two budget lines to `scripts/perf/budgets.json` and a way to play it in `scripts/perf/motion.mjs`.
4. Add it to the `motion.intents` gallery story (it picks up `INTENT_NAMES` by itself) and run the bounds check on that story.
5. The tests in `apps/cockpit/test/motionIntents.test.ts` cover every intent by name: run them.

## Not yet

- The composer's glowing edge while AI works must claim attention from the arbiter first (`TODO(phase-5): UR2`).
- Running ink in the thread waits for the thread's restyle (`TODO(phase-5): UO1`).
- Pro moments are new looks of these intents, never new intents (`TODO(phase-6): Pro seam.`).
