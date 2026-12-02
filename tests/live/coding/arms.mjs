/**
 * ------------------------------------------------------------------
 *  Title    |  The engine switch of the coding stories
 *  Ref      |  AE1 · section 4.1 (the switch) · section 4.6 · A0, A1
 *  ID       |  tests
 * ------------------------------------------------------------------
 *  Purpose  |  Name the two arms a story can run on, and the one place
 *           |  the harness changes to move a story from one to the
 *           |  other. `copied` is today's lab: the copied engine
 *           |  (vendor/opencode) with every one of its own tools.
 *           |  `core` is the same lab with Core-served tools turned on
 *           |  for the pieces under test (read, search, shell, edit),
 *           |  and the engine's own tool for each turned off.
 *  How      |  `ARMS[name].prepare(ctx)` runs before a story's run and
 *           |  returns what it set, which goes into the record.
 *           |    copied  sets nothing; the lab is as shipped.
 *           |    core    TODO(phase-2): piece A1 (the link) builds the
 *           |            per-piece setting `lab.serve.read|search|
 *           |            shell|edit|agents` (off, on for these
 *           |            notebooks, on). Until it exists the arm is
 *           |            unavailable and `--arm core` stops with a
 *           |            plain message. When it lands, `prepare` PUTs
 *           |            the pieces named by `--serve read,search,...`
 *           |            and `restore` puts them back.
 *           |  `PIECE_STORIES` is the section 4.4 table: which stories
 *           |  prove which piece, for the comparison's `--piece`.
 *  Note     |  Both arms are compared on the same model, so the live
 *           |  lab pins the lab's route (chat.default) to `--model`
 *           |  for the run (tests/live/coding/route.mjs).
 * ------------------------------------------------------------------
 */

export const ARMS = {
  copied: {
    id: 'copied',
    label: 'The copied engine with its own tools (today)',
    available: true,
    async prepare() {
      return { serve: {} };
    },
    async restore() {},
  },
  core: {
    id: 'core',
    label: 'The copied engine, with Core-served tools for the pieces under test',
    available: false,
    why: 'Piece A1 (the link) is not built yet, so Core cannot serve a tool to the lab. Run `--arm copied` for now.',
    // TODO(phase-2): AE1 piece A1. PUT the lab.serve.<piece> settings named in `ctx.serve`, return what was set.
    async prepare() {
      throw new Error(ARMS.core.why);
    },
    // TODO(phase-2): AE1 piece A1. Put every lab.serve.<piece> setting back to what it was before `prepare`.
    async restore() {},
  },
};

/** Which stories prove which piece (AE1 section 4.4). The loop (piece 9) needs every story. */
export const PIECE_STORIES = {
  read: ['C1', 'C7'],
  search: ['C1', 'C3'],
  shell: ['C2', 'C4', 'C5', 'C6', 'C8', 'C9'],
  edit: ['C2', 'C3', 'C4', 'C5', 'C7'],
  loop: ['C1', 'C2', 'C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C11', 'C12', 'C13', 'C14'],
};

/** The pieces that have a switch in the engine, in the order section 4.3 builds them. */
export const PIECES = ['read', 'search', 'shell', 'edit'];

/** The arm for a name, or an error that says which names exist and why one is not ready. */
export function armFor(name) {
  const arm = ARMS[name];
  if (!arm)
    throw new Error(`There is no arm called "${name}". Pick one of: ${Object.keys(ARMS).join(', ')}.`);
  if (!arm.available) throw new Error(`The "${name}" arm is not ready. ${arm.why}`);
  return arm;
}
