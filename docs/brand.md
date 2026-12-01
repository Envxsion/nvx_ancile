# Brand: APERTURE, as carried by NVX Ancile

Ancile belongs to the NVX family from nvx.sh, beside NVX Session and NVX Kinetix. The family shares one design language, called **APERTURE**: hairline edges, Martian Mono for data, and one expo-out ease. Ancile's own material language (below) sits on top: two worlds, surfaces with thickness lit from one direction, cut corners, and Anek Latin for words. Each product changes exactly two things: its **signal colour** and its **mark**. Anything else that differs is a bug.

The source of truth is `packages/aperture/`. It holds `tokens.css` (family), `ancile.css` (identity), `mark.tsx` and `icons/`.

## The signal

| Product | Signal | The idea |
|---|---|---|
| NVX Session | chartreuse `#dcea4f` | The signal in the tab |
| NVX Kinetix | electric cyan `#4fd6ea` | The signal down the wire |
| **NVX Ancile** | **ultraviolet `#9d86ff`** | The light just past the visible edge. The ancile was the shield that fell from the sky. |

| Token | Dark | Light | Use |
|---|---|---|---|
| `--signal` | `#9d86ff` | `#6d51eb` | Fills: primary button, active bar, the mark, live dots. Never text. |
| `--signal-ink` | `#b3a1ff` | `#593ed5` | Text and hairline strokes in signal; focus ring |
| `--signal-mid` | `#7a63e6` | `#5a3fd6` | Pressed states, gradients' far stop |
| `--signal-dim` | `#2a2160` | `#e4defe` | Tinted backgrounds: selected text and rows, the halo of a live dot |
| `--on-signal` | `#08090a` | `#ffffff` | Text on a signal fill (6.9:1 dark, 5.2:1 light, 4.5:1 under the button's lit top edge) |

**Signal is for system affordance only:** focus, the primary action, live state, the thing the AI is doing now. It's never decoration and never a status colour. Success, warning and failure have their own tokens (`--ok`, `--warn`, `--fail`). Violet is the only hue Ancile never assigns from the identity ramp, because it would sit beside the signal.

## Grounds and surfaces

| Token | Dark | Light |
|---|---|---|
| `--void` (page) | `#08090a` | `#eceef0` (cool, never warm) |
| `--chrome` (titlebar, rail) | `#0a0b0e` | `#e6e9ec` |
| `--lift` (content) | `#12151b` | `#ffffff` |
| `--lift-2` (raised work) | `#171b22` | `#f4f5f6` |
| `--lift-3` (popovers) | `#1d222a` | `#ffffff` + shadow |
| `--hair` / `--edge` | fg at 0.10 / 0.16 | fg at 0.08 / 0.12 |

Depth now follows one light (see Materials, depth and the cut): by Day tiles cast a shadow, by Night they take a lit rim. The older rule, shadows only for raised layers, is retired for tiles; flat rows, cards and panels inside a tile still separate with a hairline and a surface tint.

The **identity ramp** (`--s-coral`, `--s-amber`, `--s-jade`, `--s-cyan`, `--s-azure`, `--s-magenta`, `--s-chalk`) colours models, branches and nodes. It's one luminance band, so no item reads louder than another. Chalk is the colour-blind-safe neutral. On the light ground the ramp is darkened to hold 3:1 as thin strokes. Where a ramp colour is text (a branch name), it is drawn as `color-mix(in oklab, <hue> var(--ramp-ink), var(--fg))`: unchanged in dark, a fifth of the way to `--fg` in light, which holds 4.5:1.

## Text contrast

Every text token holds 4.5:1 on every ground (`--void` to `--panel`), on glass, and, for the inks, on a chip of its own colour (a 12% wash, the strongest the app lays under its own ink), in both themes and in every ground tint, accent, contrast, gilt mode and edition. `apps/cockpit/test/contrast.test.ts` reads the token CSS and checks all of it. The worst case for each, free edition, standard contrast:

| Token | Dark | Worst ground | Ratio | Light | Worst ground | Ratio |
|---|---|---|---|---|---|---|
| `--fg` | `#eff0ea` | lift-3 | 13.94 | `#0e1114` | void-deep | 14.84 |
| `--fg-2` | `#cfd2d5` | lift-3 | 10.52 | `#2b3137` | void-deep | 10.30 |
| `--fg-3` | `#b4b8bc` | lift-3 | 8.01 | `#4c545c` | void-deep | 6.03 |
| `--mute` | `#9aa0a6` | lift-3 | 6.05 | `#535a61` | void-deep | 5.48 |
| `--mute-2` | `#7c8a96` | lift-3 | 4.51 | `#5a6168` | void-deep | 4.92 |
| `--placeholder` | fg at 0.52 | lift-3 | 4.79 | fg at 0.60 | void-deep | 4.57 |
| `--signal-ink` | `#b3a1ff` | lift-3 | 7.20 | `#593ed5` | void-deep | 5.35 |
| `--ok` | `#7bc96f` | lift-3 | 7.93 | `#1f683c` | void-deep | 5.30 |
| `--warn` | `#d8a13c` | lift-3 | 6.91 | `#805108` | void-deep | 5.31 |
| `--fail` | `#d87d63` | lift-3 | 5.35 | `#a62f20` | void-deep | 5.40 |
| `--gilt` | `#d9b871` | lift-3 | 8.40 | `#785514` | void-deep | 5.29 |

The table above is from an earlier palette. Text takes four steps now: `--fg` (`--ink`), `--fg-2` (`--ink-2`), `--fg-3` (`--ink-mid`, drawn from `--ink-2` and `--ink-3` in `tokens/semantic.css`) and `--mute` (`--ink-3`). On the tile they read 15.2, 10.2, 7.0 and 5.1 to 1 by Day (Lime) and 16.3, 11.0, 8.0 and 6.0 to 1 by Night (Basalt), and `contrast.test.ts` fails a look whose steps close up to less than 1.5:1 apart. High contrast lifts the last two to `--fg-2`.

Placeholders are text and are held to the same 4.5:1. `--mute-3` (2.2 to 3.4:1) is for rules, dots, gutters and the offline mark, never for text; quiet text uses `--mute-2`. `--signal` is a fill, never text.

## Materials: glass, grain and gilt

- **Glass** (`.m-glass`, `.m-glass-thick`): a translucent ground (`--glass` at 0.56, `--glass-thick` at 0.7) lit along its top edge (`--glass-sheen`) with a backdrop blur. Glass is only visible over something to blur, so while it is in force the scrim under a dialog is the light `--glass-scrim` (0.36 dark, 0.4 light), not the 0.62 `--scrim`: at 80% glass over a 62% scrim under 8% of the screen came through, and glass looked solid. It is a utility and wins over the solid ground a component sets for when glass is off, but only while glass is in force: Settings → Appearance → Surfaces → Glass, transparency not reduced, effects not Light. Otherwise it steps aside and the component's own solid ground shows.
- **Grain**: one fixed layer of grey noise over the whole app, blended hard-light at `--grain-opacity` (0.05 dark, 0.045 light). Off by default (Settings → Appearance → Film grain). Above mid-grey it lightens, below it darkens, and mid-grey changes nothing, so it shows on the near-black grounds as well as the light ones without veiling either.
- **Gilt** has three modes. On is the full brass: rich ink, a wash you can see (`--gilt-wash`, 12%), a bright rim (`--gilt-line`) and the glow. Subtle greys the ink and halves the wash and rim, with a hairline for the glow. Off removes the brass. Components draw gilt grounds with `--gilt-wash` and gilt rules with `--gilt-line`, so every mode reaches them.
- Settings shows a note under Surfaces and Film grain whenever Transparency, the system or Effects overrides them, naming and linking the setting. A window that cannot blur (no `backdrop-filter`) gets the solid material, and Surfaces says so. Effects on Automatic measures slow frames against the display's own frame time, so a 50 Hz or 48 Hz panel is not taken for a struggling machine.

## Materials, depth and the cut (DX3)

The look is defined as tokens and recipes in `packages/aperture` before any screen is rebuilt. Today's screens pick it up through aliases.

**Two worlds, two default looks.** `data-theme` (`dark` or `light`) is the world: Night and Day. `data-look` is the look inside it: four by Day and four by Night (see **The eight themes** below). `data-fid` is the fidelity: `performance`, `balanced` (default) or `beautiful`. The values for lime and basalt are the approved studies', with three deliberate exceptions so the contrast test holds on the warm grounds: Day `--ok`, `--warn`, `--fail`, `--info` and `--signal` are darker than the studies', and Day `--void-deep` is the well, not the ground's darkest stop.

**Files.** `tokens/world-night.css`, `tokens/world-day.css` (the values), `tokens/semantic.css` (the contract and the shape tokens), `tokens/legacy.css` (every older name aliased onto a semantic token), `tokens/depth.css` (the shadows). Then `materials.css`, `fidelity.css`, `access.css` and `textures.ts`. All are top-level rules: no `@layer`, no nesting. New work reads the semantic names; a test fails if a look leaves one out, and another if any custom property read under `apps/` is defined nowhere.

**Depth.** Layers: 0 ground, 1 texture, 2 tiles and panels, 3 raised, air or held, 4 floating, 5 the gate, 6 system. Layers 2 to 4 each get `--cast-*` and `--contact-*`, derived from `--lx`/`--ly` (the unit vector towards the light). By Day: contact plus cast, tinted by `--shade-rgb`, never grey. By Night: a contact shadow and a rim of `--light-rgb` on the lit edge. `--elev-0..4`, `--shadow-pop` and `--shadow-modal` are aliases of these. The light is still: the sun at 11:00 by Day, a lamp at 22:30 by Night; D12 moves both.

**The cut.** Corners are cut, not rounded: `--cut-xs` 3 px (chips, badges, keycaps), `--cut-s` 6 px (controls), `--cut-m` 10 px (tiles), `--cut-l` 14 px (dialogs, the palette). Spacing runs to `--sp-10` (128 px).

**The slab.** `<Slab>` draws a cast layer, a contact layer, a side (its thickness), an edge (a 1 px padded clip, because `clip-path` swallows borders) and a face. Props: `cut`, `layer`, `material` (`solid`, `air`, `raise`), `live`, `edition`, `privacy`, `moving`. Its depth is `data-depth` (`data-layer` is the gallery's mark for a floating layer). Focus is a ring drawn inside the face (an outline with a negative offset): an outline outside the box would be clipped, and no state's shadow can replace it. Pro is a gilt top edge; private is a crenellated top edge as a mask, so focus and content are never clipped; private Pro has both in gold.

**Fidelity.** Performance: no blur, no texture, no cast; a contact shadow and a hairline. Balanced: static textures, blur on bars only, nothing drifts. Beautiful: frosted air tiles, and drift (Day) or a breathing rim (Night) on live tiles. No filter is ever animated; `backdrop-filter` is for Beautiful only, on at most six surfaces a screen.

**Access.** Reduced transparency makes air and bars solid. High contrast raises `--ink-3` and doubles the hairlines. Forced colours use system colours and 1 px edges with no shadows; status keeps its shape.

**Night's cast.** Night slabs keep the studies' black underlay (`--cast-alpha-2..4` 0.6 to 0.72); menus and dialogs keep today's dark shadow. By Day the cast is tinted by `--shade-rgb`.

**Day's status colours.** The darkened Day `--ok`, `--warn`, `--fail`, `--info` and `--signal` that the contrast test forced are the shipped values. A status is also always a shape (DX1), so the studies' brighter hues survive as fills where text does not sit on them.

**Gold.** `--gold` and `--glint` are the family's two golds, in both worlds. The Day `--gold` (`#8f6a17`) is the studies' value and is below 4.5:1 as text on the warm grounds: it is for edges and marks, and words beside it stay in `--ink`. `--glint-1` and `--glint-2` (gold to saffron, beside `--gold` and `--glint` in each world file) are the stops of the mark's Pro heart.

**Gallery.** `aperture.materials` draws every recipe in every state, in both worlds, and again in Performance, Beautiful and Reduced transparency. Two rules guard it: the Tab walk fails on a focus ring a `clip-path` cuts off, and a screen with more than 6 `backdrop-filter` surfaces fails (`backdrop`).

## Type

- **Anek Latin** (OFL, variable, Latin and Latin-1 subset in `packages/aperture/src/fonts/`) for everything that is read. Body sits at width 100; headings are set 14 wider (`--wdth-display`, 112 to 118 in the studies). Archivo is removed from Ancile; nvx.sh keeps it. The Settings choice keeps its stored value `archivo` and is labelled Anek Latin.
- **Martian Mono** only for data: ids, hashes, token counts, costs, timestamps. Never for words.
- Upright throughout: no italics.
- Sentence case. Labels can be small caps-height uppercase, tracked at most 0.06em.
- App scale:

  | Role | Size | Leading |
  |---|---|---|
  | micro | 10.5 | |
  | small | 12 | |
  | UI | 13 | 1.4 |
  | body | 14.5 | |
  | reading | 15.5 | 1.65, 72ch measure |
  | h3 | 17 | |
  | h2 | 22 | |
  | h1 | 30 | |

## The mark

The ancile was the figure-of-eight shield of Mars, waisted on both sides. Numa had eleven identical copies made so the true one could never be singled out, which suits a product built on branches that share an origin.

The mark draws the shield as **two contours that never close**, the family's open-mark trait. Both halves carry equal weight (opacity 1). Inside them is the **Pearled heart** (LG1, option C): an open ring that rests at 240 degrees with two small pearls in its opening, and a solid core. While work runs the ring grows and takes up a pearl at each step (at 280 and 320 degrees), and it never closes. Geometry is exported from `mark.tsx` (`MARK`, `RING`), so the app icon and the titlebar mark are the same object. There are three cuts of the one drawing, chosen by the size it is shown at:

| Cut | Shown at | Halves | Ring | Pearls | Core |
|---|---|---|---|---|---|
| master | over 40 px | stroke 2 | stroke 2, opacity 0.62 at rest, grows to 300 degrees below 51 px and to 320 from 51 px | two, r 0.85 | r 1.8 |
| small | 21 to 40 px | stroke 2.3 | stroke 2.1, opacity 0.7 at rest, grows to 280 degrees | none | r 2.1 |
| favicon | 20 px and below | stroke 3.4, parted wider | none | none | r 2.8 |

**The gap floor.** The ring's clear gap between its round caps is 1.5 px or more at every size drawn. `ringReach(cut, px)` returns the furthest the ring may grow at a size, and `ringGapPx` measures the gap (the chord between the cap centres, less one stroke). A test checks every size from 12 to 171 px and fails on a planted 300 degree small cut.

On Pro the heart turns gold: the ring, the pearls and the core take a gold to saffron gradient (`--glint-1` to `--glint-2`, set for Night and Day in `tokens/world-night.css` and `tokens/world-day.css`) and the ring's opacity rises by 0.3. While the ring grows, its end, where the newest pearl was taken up, catches a glint in the lightest gold (not in Performance, which drops the glint). The halves stay violet. It follows `data-edition="pro"` on `<html>`, and it steps aside for a model's own tone, offline and alarm, because gold is never a state.

Every state moves on a motion intent from D11 (`motion/mark.ts`, `docs/motion.md`), so the mark picks no timing of its own.

| State | Motion | Meaning |
|---|---|---|
| `idle` | Still, the ring at rest | Ready |
| `thinking` | The ring grows a pearl at a time on Think; with no step count it repeats three rests (240, 280, 320 degrees) where the fidelity mode keeps loops | Planning, retrieving |
| `streaming` | As thinking, and the core beats | Writing a reply |
| `ask` | **Halves close in**, the pearl still to go gives one firm pulse on Alert, then holds, lit | Waiting for your approval: the shield shuts until you answer |
| `offline` | Grey, still | Not connected |
| `alarm` | Fail colour, two shakes | Something failed |

States change speed, distance and colour, never the geometry. Reduced motion and Still hold the ring at the length the work has reached, at full strength, with the pearls still to go, so working never reads as idle. Performance keeps the steps and drops the loop and the glint.

**App icon** (`icons/icon-128.svg`), the family formula:
- a 96 px squircle at radius 24
- a graphite gradient ground
- a top-lit edge
- a soft signal glow at 0.22
- the mark (master cut, the ring at its 240 degree rest with both pearls) in a three-stop signal gradient (`#cdc1ff`, `#9d86ff`, `#7a63e6`), with a blurred twin for bloom

The desktop icons (`apps/desktop/src-tauri/icons/`) are generated from `apps/cockpit/public/icon-128.svg`. After changing the drawing, copy it there from `packages/aperture/src/icons/` and run `pnpm --dir apps/desktop icons`; delete the `android` and `ios` folders it also writes.

**Favicon** (`icons/favicon.svg`): the favicon cut, transparent. The ring disappears at 20 px and below. On a light browser it steps down to the light-ground ink.

The app icon and the favicon stay violet for every edition, Free and Pro. Gold is only in the in-app mark. Also in `icons/`: `mark.svg` (master, violet, transparent), `mark-mono.svg` (`currentColor`, for menus and the tray) and `mark-light.svg` (the deeper violet, for light grounds).

## Pro: gilt

Gold is the Pro accent and means owned, kept or earned; violet stays Ancile's identity and the only colour for focus, the primary action and live state. Gold is never a status, an error, a link or a focus ring. `packages/aperture/src/pro.css` holds the kit.

**The eight themes.** Each is a world of its own, not a recolour: its own ground and texture, its own light, and small quirks of motion and touch that stay inside the theme (a theme changes only duration, ease and press tokens, and draws its touch decorations on a slab's face). Day: `lime` (Lime plaster, the default), `ivory-silk` (warm off-white, woven grain, soft diffuse light with a sheen that follows the light, a longer and softer settle), `sandstone` (warm buff, sand grain and faint strata, low raking light, a crisp settle, the grain a touch stronger under the pointer) and `chalk-paper` (cool matte white, paper tooth, flat overcast light, quick dry motion, a pressed control that looks pressed into the paper). Night: `basalt` (the default), `obsidian` (glassy near-black, sharp small highlights, raised layers that catch a faint reflection), `ember` (charcoal with a warm undertone and ash grain, a low warm glow from below, hover that warms very slightly) and `maroon-silk` (deep maroon-black, woven grain, a warm sheen like low lamplight, the same drape as Ivory silk). Suggested pairs, offered as presets in Settings › Look: Lime plaster with Basalt, Ivory silk with Maroon silk, Sandstone with Ember, Chalk paper with Obsidian; any Day theme and any Night theme still work together. A theme is a file, `packages/aperture/src/looks/<id>.css`, that defines every semantic token and keeps its rules under `[data-theme][data-look='<id>']` or `:root[data-look='<id>']`; its texture is in `textures-more.ts`; its swatch is in the Settings folder. Lime plaster and Basalt are in the entry; the other six are lazy chunks, put on the page before the theme is named on `<html>` and cached for the next start's first paint (`looks.ts`, `BOOT_SCRIPT`). The signal stays violet in all eight, gold and saffron stay for Pro and highlights, and gilt must read as gilt in each (a test checks its hue, its chroma and its distance from `--warn`). Every theme is held to `contrast.test.ts` at every dial, and the Day themes darken the shared accents and subtle gilt where their ground needs it (the last rules of each Day theme file). Performance keeps a theme's colour and draws none of its texture or face decorations.

**Pro is never the base colour.** On `<html data-edition="pro">` (set by the Cockpit from the licence, replayed before first paint by the theme script) no ground, ink, edge or signal token changes: the Pro edition reads as Free does, so a ground tint a person chose holds, and High contrast needs no Pro case. `contrast.test.ts` fails if the edition changes a token. What Pro adds is gilt, drawn from `--gold` (edges, rims, glows, marks) and `--glint` (the light on them), with `--glint-1` and `--glint-2` for the mark's heart.

Gold is for edges and marks. Day `--gold` is below 4.5:1 as text on the warm grounds, so the words beside it are `--ink`. `--on-gilt` (`#1a1306`) is the text on the pill's fill and holds 8:1 or more on every stop, in both worlds. The legacy `--gilt*` brass (pins, the verified seal, committed memory) is unchanged and still measured as text ink by the contrast test; UO1 and DX5 move those screens onto `--gold` and `--glint` as they rebuild them.

**The gilt kit**, in both editions:

- `.gilt-frame` a 1 px gilded edge that follows any radius (`--gilt-frame-o` sets its strength); `.gilt-frame--quiet` for a locked Pro card in the free edition.
- `.pro-card` depth that answers a hand: 2 px up and the frame brightens on hover, settles on press.
- `.gilt-action` one sheen over a primary Pro action when it is reached; the fill stays violet.
- `.gilt-pill` dark ink on the glint (never light text on gold).
- `.edition-mark` the status bar's Pro mark: the words in ink, the seal in gold. And `.pro-awaken`, the one moment Pro arrives: a gilded line runs round the window once (a key turns Pro on, or a Pro build opens for the first time). Nothing moves with reduced motion.

Budget: one gilded thing per cluster. A screen Pro has unlocked wears one frame (its headline) and one sheen (its primary action); its cards gild only under the hand.

## Naming

| Where | Write |
|---|---|
| UI, titles, docs | **NVX Ancile**, then "Ancile" |
| The lockup | `NVX` heavy, `Ancile` regular in a quieter tone, beside the mark |
| Page titles | `<Page> · NVX Ancile` |
| Repo, packages, env | `nvx_ancile`, `@nvx/*`, `ANCILE_*` |
| Domain, bundle | `ancile.nvx.sh`, `sh.nvx.ancile` |
| Company | `nvx.sh`, lowercase. Footer: "A product from nvx.sh" |

## Voice

Plain, concrete, second person, British spelling. Say what something does, not how clever it is.

| Do | Don't |
|---|---|
| "Start node" | "Submit" / "Launch 🚀" |
| "Waking your GPU node · about 90 s" | "Please wait…" |
| "Anthropic rejected the API key. Update it in Settings → Models." | "Oops! Something went wrong." |
| "No sources yet. Drop files here, paste a link, or pull in a past thread." | "Nothing to see here!" |
| "Answered by GPT-5.5 · Sonnet was unavailable" | Hiding the fallback |

- Errors don't apologise and are never vague.
- An action keeps one name through the whole flow: the button "Archive" gives the toast "Archived".
- No em dashes in UI copy. No exclamation marks.

## Do and don't

- **Do** use tokens. A literal colour in a component is a bug.
- **Do** let one thing per view carry signal. If everything is violet, nothing is.
- **Do** use the radius ladder. Controls are tight (5–7 px), surfaces soft (10–14 px), state is a pill. One radius on everything is the generic-SaaS tell.
- **Don't** put gradients on surfaces, glassmorphism on scrolling content, or a warm cream light theme.
- **Don't** set words in Martian Mono.
- **Don't** add a "PRO" badge to every Pro feature. Pro is named once per view: the pill on the licence (or on a locked feature's card) and the edition mark in the status bar.
