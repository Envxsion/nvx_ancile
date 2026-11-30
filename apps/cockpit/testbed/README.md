# Testbed pages

Dev-only pages that draw one piece of the Cockpit on its own, for screenshots, design review and tests. They are served by the dev server (`pnpm --filter @nvx/ancile-cockpit dev`, `/testbed/<name>.html`) and are **never part of the release build**: its only input is `index.html`.

| Page | What it draws | Used by |
|---|---|---|
| `answer.html` | An answer with an artifact card and Python steps | `tests/e2e/artifacts.spec.ts` |
| `artifact.html` | The artifact frame, under its own policy | `tests/e2e/artifacts.spec.ts` |
| `images.html` | Thread images, under the image policy | `tests/e2e/images.spec.ts` |
| `python.html` | The Python sandbox | `tests/e2e/interpreter.spec.ts` |
| `gallery.html` | **The states gallery**: every registered component in every state | `pnpm test:gallery` (`tests/gallery`) |

## The states gallery

`pnpm gallery` opens it on `http://127.0.0.1:7912/testbed/gallery.html`, with no Core behind it. Pick a component and a state on the left; the top bar switches the world (Night or Day), the words (normal or hard), the dial profile (default, max, min, calm) and, for a window-wide state, where it is pinned. Play runs the steps that open a menu or type an `@`.

It is built by its own config, `vite.gallery.config.ts` (output `dist-gallery/`, gitignored, never packaged), and checked by `tests/gallery`. Four things keep it out of the app: the release build has no gallery input; a vitest test (`test/galleryIsolation.test.ts`) fails if anything in `src/` but a story imports it; `scripts/no-gallery.mjs` fails the release build if `dist/` holds the gallery page, a story file or the sentinel string; and the gallery CI job runs that script on the real release build.

### Adding a story

Put `Name.stories.tsx` beside the component and default-export `defineStories({ id, title, minTile, maturity, states })` from `testbed/gallery/define`. All ten standard states are required, each a state or `na('a reason of ten characters or more')`; add states of your own freely. `render(ctx)` gets `ctx.str` and `ctx.num` (the normal or the hard words), `ctx.list(n)`, `ctx.api()` to answer a call to Core, `ctx.query()` to seed the query cache and `ctx.ago()` for a time. Menus, popovers, dialogs, toasts and the palette are `stage` states: drawn in the whole window, opened by `play` steps (real clicks and typing), pinned at each corner and the centre.

`docs/testing.md` has the rules, the opt-out, the baseline and the commands. Put every new component on the list in `test/galleryStories.test.ts`.
