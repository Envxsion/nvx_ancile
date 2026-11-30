/**
 * ------------------------------------------------------------------
 *  Title    |  CMP1: which cards a model may draw, read where the tool is described
 *  Ref      |  roadmap DI1, GU1 (CMP1, CMP1b)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  The person chooses (Settings > Answers) whether a model
 *           |  may lay out its own card (compose), may use only the
 *           |  pre-made kinds, or must use compose as its default
 *           |  ("Cards in answers"), and whether it may also draw a
 *           |  live canvas, a page that moves or turns ("Live canvas
 *           |  in answers"). The choices have to reach the words the
 *           |  model reads about `surface_emit`, and the tool has to
 *           |  hold to them.
 *  How      |  `reading.surfaceCards` and `reading.liveCanvas` live in
 *           |  the preferences document (`prefs.doc.everywhere`). The
 *           |  tool is built for the two and registered; when either
 *           |  stored value differs the tool is built again and
 *           |  registered over the first, so its description (and the
 *           |  tools block of the next request: an expected `tools`
 *           |  break for the prefix guard) follows the settings. They
 *           |  are read at start and then every few seconds, from one
 *           |  read of the document; a change reaches the next answer.
 *  Note     |  Kept separate so main.ts stays small: this reads the one
 *           |  document itself instead of taking the preferences
 *           |  service as a new argument.
 *           |  TODO(phase-5): re-build on the `setting.changed` event
 *           |  in place of the read, when the wiring is handed the bus.
 * ------------------------------------------------------------------
 */

import {
  asCardsMode,
  asLiveCanvas,
  DEFAULT_LIVE_CANVAS,
  DEFAULT_SURFACE_CARDS,
  type SurfaceCardsMode,
} from '@nvx/contracts';
import { PgSettings } from '../settings';
import type { ToolOverride, ToolRegistry, ToolSpec } from '../tools/registry';

export const CARDS_SETTING = 'reading.surfaceCards';
export const CANVAS_SETTING = 'reading.liveCanvas';
export const PREFS_KEY = 'prefs.doc.everywhere';
const EVERY_MS = 5000;

export interface CardsDeps {
  sql: ConstructorParameters<typeof PgSettings>[0];
  tools: Pick<ToolRegistry, 'register'>;
  make(mode: SurfaceCardsMode, canvas: boolean): ToolSpec;
  override?: ToolOverride | undefined;
  /** Read again this often (ms); a test passes 0 and calls `refresh` itself. */
  every?: number;
  /** A reader of the stored mode, when the preferences are somewhere else (a test). */
  read?: () => Promise<unknown>;
  /** The same for the live canvas switch. A test that gives `read` and not this one leaves the switch on. */
  readCanvas?: () => Promise<unknown>;
}

export function wireCards(d: CardsDeps) {
  let mode: SurfaceCardsMode = DEFAULT_SURFACE_CARDS;
  let canvas = DEFAULT_LIVE_CANVAS;
  const put = () => d.tools.register(d.make(mode, canvas), d.override);
  put();
  const store = new PgSettings(d.sql);
  // One read of the preferences document for both values, each time they are refreshed.
  let doc: Promise<Record<string, unknown> | undefined> | null = null;
  const values = () =>
    (doc ??= store
      .get<{ values?: Record<string, unknown> }>(PREFS_KEY)
      .then((v) => v?.values)
      .catch(() => undefined));
  const readMode = d.read ?? (async () => (await values())?.[CARDS_SETTING]);
  const readCanvas =
    d.readCanvas ?? (d.read ? async () => undefined : async () => (await values())?.[CANVAS_SETTING]);
  async function refresh(): Promise<SurfaceCardsMode> {
    doc = null;
    const nextMode = asCardsMode(await readMode().catch(() => undefined));
    const nextCanvas = asLiveCanvas(await readCanvas().catch(() => undefined));
    if (nextMode !== mode || nextCanvas !== canvas) {
      mode = nextMode;
      canvas = nextCanvas;
      put();
    }
    return mode;
  }
  void refresh();
  const every = d.every ?? EVERY_MS;
  const timer = every > 0 ? setInterval(() => void refresh(), every) : null;
  timer?.unref?.();
  return {
    refresh,
    mode: () => mode,
    canvas: () => canvas,
    stop: () => {
      if (timer) clearInterval(timer);
    },
  };
}
