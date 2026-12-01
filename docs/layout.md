# Layout: sizes, what gives way, and targets

How a component in NVX Ancile fits any space: a tile, a dock, a slide-over, a 240-pixel strip or a 5120-pixel ultrawide. The rules are in [DESIGN.md §13.10](../DESIGN.md); the code is in `apps/cockpit/src/runtime/` and `packages/aperture/src/context.css`.

The short version:
- **Size to your pane, never the window.** A component reads the size class of the pane it sits in.
- **Declare what gives way first**, in order, and what never does.
- **Use the target tokens** for anything a person presses. Never write `@media (pointer: coarse)` in new code.
- **Ask the context engine** what the person is using. Never read `pointerType` or `matchMedia` to guess.

## Size classes

One list, by the pane's content width in CSS pixels (`runtime/sizeClass.ts`, `SIZE_CLASSES`). CSS, hooks and the tiler all use it.

| Class | Width | What changes |
|---|---|---|
| folded | under 240 | Only the head shows; the tiler offers the pane as a tab or a bar card |
| slim | 240 to 359 | One column. Meta hides, labels become icons with a title, actions go into the "…" menu, side sheets open over the body |
| narrow | 360 to 559 | One column. Meta shows on hover or focus. Side sheets open over the body |
| medium | 560 to 899 | The usual form. A side sheet docks inside the pane at 280 to 320 |
| wide | 900 to 1279 | Two columns where the content has them. Reading text holds 60 to 80 characters |
| vast | 1280 and over | The calm centre: content holds its measure and the ground shows either side |

Height: **short** under 480 (the head compresses to 32 px and the foot hides), **regular**, **tall** from 900.

The gallery draws every story at 240, 360, 560 and 900 (each class at its narrowest); a state with `breakpoints: [240, 360, 560, 900, 1280]` is also drawn one pixel either side of each boundary.

### In CSS

A pane is a size container named `tile` (the gallery's tiles and WS4's tiles use the same name). Write layout rules mobile first, at the class widths:

```css
.runs-list { display: grid; }
@container tile (min-width: 900px) {
  .runs-list { grid-template-columns: 1fr 1fr; }
}
```

The pane also carries `data-size` and `data-height` (`[data-pane][data-size='slim']`), for rules that are easier by name, and the scale tokens below.

### In React

```tsx
import { Pane, usePaneSize, useSizeClass } from '../runtime';

<Pane as="section" aria-label="Runs">…</Pane>          // a pane: container, data-size, context
const { size, heightClass } = usePaneSize();            // the nearest pane's class (the window's if none)
const { size } = useSizeClass(ref);                     // a component that measures its own box
```

`atLeast(size, 'wide')` and `below(size, 'medium')` compare classes. Keep the pane element from being the scroller: a scrollbar that comes and goes changes its width (the observer holds a class that flaps, and looks again a quarter of a second later).

The rail, the drawer and the bars are the window's chrome, not content: they alone answer to the window, through `useWindowBelow(SHELL_BREAKS.…)`, whose numbers `shell.css` shares.

## What gives way first

Every component lists its parts in the order they give way as space shrinks, and what never does (the primary content and the way out). UR3 makes this part of the design contract; the type is `SizeDecl`.

```ts
const CARD: SizeDecl = {
  min: [240, 112],
  ideal: [560, 320],
  giveWay: [
    { part: 'meta', form: 'hover', below: 'medium' },  // meta on hover or focus under medium
    { part: 'meta', form: 'hide', below: 'narrow' },   // then hidden
    { part: 'labels', form: 'icon', below: 'medium' }, // labels become icons with a title
    { part: 'actions', form: 'menu', below: 'narrow' },// actions move into "…"
    { part: 'body', form: 'hide', below: 'slim' },     // folded: the head only
  ],
  keep: ['title', 'close'],
};
const way = useGiveWay(CARD);    // way.get('actions') === 'menu'
```

Forms: `hover`, `icon`, `menu`, `over` (a side sheet opens over the body), `hide`. List the first to give way first: a later step never gives way in a wider pane than an earlier one. `checkSizeDecl` says what is wrong with a declaration; `DEFAULT_GIVE_WAY` is the usual order. The story `runtime.size-classes` draws a card built this way at every class.

## Morph to fit

**Text** narrows first (the width axis, down to 92 for body text and 85 for labels and titles), then wraps (two lines for a label, three for a title), then truncates with the full text as its title and in the accessibility tree. Put `className="fit"` on the element and call `useFitText(ref, 'label' | 'title' | 'body' | 'line', text)`. Body text wraps freely and never truncates; `line` keeps to one line (a tab, a folded pane's head) and truncates after narrowing.

**Texture, light and motion** scale with the pane. A pane carries:

| Token | slim | narrow | medium | wide | vast |
|---|---|---|---|---|---|
| `--pane-travel` (an arrival's distance) | 4px | 6px | 8px | 12px | 16px |
| `--pane-time` (a duration multiplier) | 0.85 | 0.92 | 1 | 1.08 | 1.15 |
| `--pane-contour` (contour spacing) | 48px | 56px | 64px | 80px | 96px |
| `--pane-contact` (contact shadow and rim) | 0.7 | 0.85 | 1 | 1.2 | 1.4 |

Folded is as slim, with a contact of 0.6. Grain stays at device pixels. In script, `PANE_SCALE`, `scaleMotion(spec, size)` and `paneMotion(intent, size, base)` give the same numbers; D11's motion intents supply `base` when they land.

## Targets

Measured numbers (5 Nov):

| Input | Minimum | Primary controls | Large targets on |
|---|---|---|---|
| Touch, on any device | 44 | 44 | 48 |
| Mouse or trackpad | 24 | 32 | 44 |
| Pen | as the last of touch or fine | as that mode | as that mode |

Neighbouring hit areas never overlap. A hit area may be larger than the drawn control only into free space.

Use the tokens from `context.css`:
- `--ctl` and `--ctl-pri`: the drawn control's smallest size. `min-height: max(28px, var(--ctl))`.
- `--hit` and `--hit-pri`: the hit area. Add the class `hit-area` (or `hit-area hit-area--pri`) to grow the hit area round the drawn control, outside the layout, where the space round it is free. It uses `::after`.

**A change of input never moves what is under your finger.** When a finger arrives on a screen drawn for the mouse, hit areas grow at once (`data-hit`); drawn sizes follow at the next calm moment (`data-sized-for`: no pointer down, nothing held, half a second without input), and the thing that was touched is kept where it was on screen. Going back to mouse sizes waits until touch has rested for eight seconds, so a 2-in-1 laptop used with both does not flap. A layer opened by an input (a menu, a sheet) is new, so it is drawn for that input at once: spread `layerInputProps(openedBy)` on its root, as the object menu does.

## The context engine

`runtime/context.ts` knows, live and as the layout shows it (`settled`):
- **input**: `fine`, `touch` or `pen`, and the last device used (`mouse`, `trackpad`, `touch`, `pen`, `keyboard`); `recent` lists what was used in the last minute;
- **hit**: what targets are sized for (pen follows the last of touch or fine);
- **deviceClass**: `tablet` (touch first, one main tile and a slide-over; a 2-in-1 laptop with its keyboard detached, whatever its width), `laptop` (two tiles), `desktop` (three tiles), `ultrawide` (a calm centre column);
- **display**: the setup key (the same for the same displays, whichever the window is on), the displays with their scales, and the one the window is on;
- **orientation**, **detached** (the keyboard off a detachable), **large**, **density**, **experience**.

Hooks: `useInputMode()`, `useSizedFor()`, `useDeviceClass()`, `useDisplayKey()`, `useExperience()`, `useContextFact(key, 'live' | 'settled')`. Every change is also an `ancile:context` event on `window`. `hoverOpens(e)` says whether hover may open something (a mouse, or a pen held above the screen). A drag holds the layout with `contextEngine().hold('drag')` and lets go when it lands.

The browser cannot see every display, their scales or a detached keyboard; the desktop shell sends them with `setShellFacts`. Without it, the key is the current screen's size and a detached keyboard is read from the pointers.

## Size memory

`useSizeMemory(component, ref, { real, rows, fallback })` keeps a component's last real size (per display setup, per size class) and gives its skeleton that size, so nothing shifts when the content lands. It is kept on this device only.

## Layouts

The side space (UX1a) is kept per notebook and per **display class**, by the window's width: laptop under 1600 px, desktop 1600 to 2199, wide 2200 to 2999, ultrawide 3000 and over (`DISPLAY_CLASSES`, `useDisplayClass()` in `runtime/sizeClass.ts`; browser zoom counts, so 200% on a 1920 screen is a laptop). It stores what was docked (`WorkspaceState.sides`), never pixels, so a layout made on a 3440 px monitor opens on a 1366 px laptop with the same panes fitted to the room. The display setup key (`useDisplayKey()`) stays for named layouts per setup, which are Pro (`TODO(phase-6): Pro seam.`), and for sync (SY1). The tiler places each pane by its intent and minimum (`apps/cockpit/src/workspace/surfaces.ts`) and never draws one under its minimum (`room.ts`).

### The side space and the measure

- **Nothing opens by itself.** The side space is empty until you ask: Ctrl+K ("Show the sources of this answer beside the thread", "Show why beside the thread", "Show the steps of this run beside the thread", "Open a second thread beside this one", "Close everything beside the thread") or the Layouts menu.
- **The measure.** Lines of an answer hold 60 to 80 characters at every width (Reading width: Narrow 60, Normal 72, Wide 80; Full is your own choice). The composer sits in the same column. A wide screen gives the room beside the thread, not longer lines: the column itself reaches 1,060 px for tables, code, cards and tool steps, but paragraphs, lists, headings and quotes keep the measure inside it (about 70 to 80 characters of real prose at Normal; a `ch` is the width of a zero, wider than a letter, so the setting is drawn as 0.8 `ch` for each character, `CH_PER_CHAR` in Aperture's prefs.ts).
- **Narrowing.** Panes beside the thread fold into the bar before anything else gives way, in this order: a second thread, the steps, why, the cited sources. The thread keeps room for 60 characters while any pane sits beside it. The status bar says what folded and how to bring it back; they return when the window grows.
- **Density** (Settings, Layout and bars) changes spacing only, never the size of text.
