/**
 * ------------------------------------------------------------------
 *  Title    |  Which routes need what
 *  Ref      |  DESIGN.md §4.1, §5.8 · docs/api.md (Calling the API)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Sort every /api/v1 route by what proves the caller is the
 *           |  owner: nothing (the pairing routes, whose one-time code
 *           |  or pending cookie is the credential), the install key
 *           |  (mint a code, the terminal's confirm), the paired
 *           |  browser's session (approvals, grants, permissions, scopes,
 *           |  privacy and the other routes that decide what an agent may
 *           |  do), or either (the rest).
 *  How      |  accessFor(method, path, query) answers one of 'open',
 *           |  'key', 'session' or 'any'. The paths are matched after
 *           |  cleanPath() has collapsed `//`, `./` and the /api/v1
 *           |  prefix, so a rule cannot be walked around with a spelling.
 *  Note     |  Split from localAuth.ts, which keeps who holds a session.
 *           |  Adding a route that decides what an agent may do: add it
 *           |  here, as a session route, in the same change.
 * ------------------------------------------------------------------
 */
/* ---- which routes need what ---------------------------------------------------- */

export type Access = 'open' | 'key' | 'session' | 'any';

export const isMutating = (method: string) => !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());

/** Routes the paired browser alone may use, whatever the method: they list or answer what agents asked. */
const SESSION_ALWAYS: RegExp[] = [
  // Who is paired, and whether a new browser may be: the owner's answer, from a browser that is already theirs
  /^\/session\/(pairings|paired)(\/|$)/,
  /^\/approvals(\/|$)/,
  /^\/grants(\/|$)/,
  /^\/auto(\/|$)/,
  // WS2: your terminal is yours: reading it or typing in it is the paired browser's alone, on every method
  /^\/terminals(\/|$)/,
  // SC11: "This was wrong" cases hold a redacted copy of what an agent did; filing, closing and reading them are yours
  /^\/cases(\/|$)/,
  // DI3b: a view reads what you spent and what ran; drawing it is the paired browser's alone, never a script's
  /^\/surface-views(\/|$)/,
  /^\/surfaces\/[^/]+\/data\/?$/,
];

/**
 * Routes where changing anything is the paired browser's alone (reading them is open to a
 * script with the key). The rule: a change to what agents may do, to where data goes, to what
 * runs unattended, or that deletes in bulk or cannot be taken back.
 *
 * What is learnt, shared or read: how memory learns, usage statistics, hosted helper models and OCR
 * (the close action and the update channel stay open to the key).
 *
 * What agents may do: permissions, scopes and tool presets, the privacy policy, MCP servers and
 * the apps allowed into Ancile's own MCP server, Claude Code's MCP servers, projects and session
 * folders, and answers to memory proposals and imports.
 *
 * Where data goes: API keys (and the GitHub token), models and providers (custom endpoints and
 * gateways can send prompts elsewhere), routing chains, OpenRouter routing, the compute provider,
 * testing a key against an address, finishing setup (it sets the permission preset).
 *
 * What runs unattended or beyond the window: automations (create, edit, enable, run now, delete),
 * Claude Code settings, sign-in and install, the lab's settings, the interpreter's claim and result
 * (only the window runs Python).
 *
 * Licence, sync and data safety: licence activation and refresh, Pro's sync (devices, settings;
 * also by feature, see pro/routes.ts), restoring a backup, tidying storage, emptying the Trash,
 * removing anything from Recently deleted for good, restoring a notebook from it, and the storage
 * limits. Deleting a notebook with everything in it is the same (see BULK_DELETE below).
 */
const SESSION_WRITES: RegExp[] = [
  // "after review" means you, in the window: a script must not resume a run that already caused something
  /^\/runs\/[^/]+\/retry-after-review\/?$/,
  // HO2c: resuming is the same review; handing a record to another model or engine sends it somewhere
  /^\/runs\/[^/]+\/(resume|hand-to)\/?$/,
  // LB5: undo, redo and going back to a message change files and the project's git: the person's own action, never a script's
  /^\/runs\/[^/]+\/undo(-file)?\/?$/,
  /^\/messages\/[^/]+\/undo-to\/?$/,
  /^\/undo(\/|$)/,
  /^\/threads\/[^/]+\/handover(\/confirm)?\/?$/,
  // CC5: a handoff pack holds words from a thread and loading one sends them to a model or engine: the person's own action
  /^\/threads\/[^/]+\/handoff-packs\/?$/,
  /^\/handoff-packs(\/|$)/,
  // EX1: an export holds everything you keep and an import reads a folder from this disk, so a script with the key may not start one
  /^\/portability(\/|$)/,
  // what agents may do
  /^\/permissions(\/|$)/,
  /^\/(notebooks|threads)\/[^/]+\/scope\/?$/,
  // SC4: what a run's outgoing text is for changes what the need-to-know check lets through
  /^\/safety(\/|$)/,
  // the project folder widens where agents write (PUT and DELETE; the GET and the check are the key's too)
  /^\/notebooks\/[^/]+\/folder\/?$/,
  /^\/tool-presets(\/|$)/,
  // W3: a persona tells agents how to behave and sets a thread's model and tools; a transformation spends tokens
  /^\/(prompts|personas|transformations)(\/|$)/,
  /^\/threads\/[^/]+\/persona(\/undo)?\/?$/,
  // M13a: publishing a skill makes its words reach agents and a patch changes them; saying a run went well teaches them: the person's own
  /^\/skills(\/|$)/,
  /^\/runs\/[^/]+\/rating\/?$/,
  /^\/privacy(\/|$)/,
  // C2: stopping processes and lifting the very-low-memory question are the paired browser's
  /^\/guard(\/|$)/,
  /^\/mcp(\/|$)/,
  /^\/claude-code\/(mcp-servers|projects)(\/|$)/,
  /^\/claude-code\/threads\/[^/]+\/folder\/?$/,
  // A4: trusting a folder lets its Claude Code hooks and servers run outside the gate: the window's alone.
  // GH1e: so is hiding its card ("Don't ask again", and the way back).
  /^\/claude-code\/threads\/[^/]+\/folder-trust(\/dismiss)?\/?$/,
  /^\/memory\/proposals\/[^/]+\/?$/,
  /^\/memory\/imports\/[^/]+\/decide\/?$/,
  // what is learnt, shared or read: how memory learns, usage stats, hosted helper models, reading scanned pages
  /^\/memory\/settings\/?$/,
  /^\/telemetry\/consent\/?$/,
  /^\/decisions\/settings\/?$/,
  /^\/knowledge\/ocr\/?$/,
  // where data goes
  /^\/credentials(\/|$)/,
  /^\/github\/token\/?$/,
  /^\/models(\/|$)/,
  /^\/routing(\/|$)/,
  // FB1, PS1: the payment order decides which source (and so which provider) answers, like a routing chain
  /^\/fabric\/orders(\/|$)/,
  // BG1: spend caps and the answer to an ask: spending past a cap is a click from the paired browser, never a script's
  /^\/budget(\/|$)/,
  // PV2a: confirming a plan's terms connects it, and the verdict check may change which plans are on
  /^\/plans\/[^/]+\/confirm\/?$/,
  /^\/plans\/verdicts\/check\/?$/,
  // a provider or a node embeds your passages: where they go is the paired browser's to say
  /^\/knowledge\/embeddings\/config\/?$/,
  /^\/openrouter\/routing\/?$/,
  /^\/compute\/provider\/?$/,
  // CM2: a stop command run on your machine unattended (by the idle rule), and its SSH key
  /^\/compute\/nodes\/[^/]+\/wake-settings\/?$/,
  /^\/setup\/(complete|providers\/test)\/?$/,
  // what runs unattended, and what only the window does
  /^\/automations(\/|$)/,
  /^\/claude-code\/(settings|sign-in|sign-out|install)\/?$/,
  // EH1a: an engine against its maker's terms, installing code, and an engine's own sign-in are the window's to start.
  // EH1f: fetching or removing an engine's runtime installs or removes code, so it is the window's too.
  /^\/engines\/[^/]+\/(terms|install|sign-in|runtime|key)\/?$/,
  /^\/lab\/settings\/?$/,
  // WB2a: where web searches go (a proxy, the contact address sent to engines, engines on or off)
  /^\/search\/settings\/?$/,
  /^\/interpreter\/requests\/[^/]+\/(claim|result)\/?$/,
  // licence, sync, data safety
  /^\/license(\/|$)/,
  /^\/pro\/(sync|licen[cs]e)(\/|$)/,
  // IB1b: retrying or dismissing a message the bus set aside is the window's to say
  /^\/system\/bus\/parked(\/|$)/,
  /^\/system\/restore(\/|$)/,
  /^\/system\/startup\/restore\/?$/,
  /^\/system\/tidy\/?$/,
  // DR1: safe mode switches off what runs unattended (engines, automations, extensions) and restarts Core
  /^\/system\/safe-mode\/?$/,
  // BA1: following a checkout makes the app run that folder's code, and its build scripts, at the next start: the window's alone
  /^\/system\/desktop\/follow\/?$/,
  /^\/threads\/trash\/empty\/?$/,
  // CS1: deleting an engine's own session files, outside NVX Ancile's data folder and its backups
  /^\/threads\/[^/]+\/stored-in\/clean\/?$/,
  // Recently deleted: removing for good, and restoring a notebook (it re-applies limits and permissions)
  /^\/trash\/empty\/?$/,
  /^\/trash\/[^/]+\/[^/]+\/delete\/?$/,
  /^\/trash\/notebook\/[^/]+\/restore\/?$/,
  // Whether an artifact may reach the network is a safety switch for what a page the model wrote can do
  /^\/threads\/[^/]+\/artifacts\/[^/]+\/network\/?$/,
  // The storage limits delete data when the daily pass applies them
  /^\/storage\/limits\/?$/,
  // HI1: restoring, keeping, repairing and deleting a version, the history limit and the tidy-up move or remove data
  /^\/history(\/|$)/,
  // Going back to how settings were at a time moves every setting at once, privacy and safety rows included.
  // (PUT /settings/:scope and an undo stay open to the key: the service refuses a privacy or safety row
  // to anything but you, from this browser.)
  /^\/settings\/restore\/?$/,
  // IL1a: resetting what NVX Ancile learned about a model changes routing; a script must not wipe a poor record
  /^\/signals\/reset\/?$/,
  // RF1a: which tools a notebook's new threads carry is yours to change, from this browser
  /^\/notebooks\/[^/]+\/lean-context\/?$/,
  // RF1b: which models Plan, Build, Review uses, and Budget's background-job choices, are yours to change
  /^\/efficiency\/presets\/?$/,
  // RF1c: accepting a suggestion changes a setting, and Undo changes it back: from this browser
  /^\/efficiency\/retro\/?$/,
  // FR1: the free models check sends this computer's address to two public lists, and "I have looked" lets an offer
  // whose terms got worse be used again: the person's own, from this browser
  /^\/free(\/|$)/,
  // NK1a: accepting a suggestion makes the change it holds (an agent or an outside app wrote it): only you, in the window.
  // Moving every note between rows and files is a bulk move of your notes, so it is yours too.
  /^\/notes\/suggestions\/[^/]+\/decide\/?$/,
  /^\/notes\/storage(\/|$)/,
  // CD1a: turning a language server on fetches a program and runs it on this computer: the paired browser's alone
  /^\/code\/servers\/[^/]+(\/(enable|disable))?\/?$/,
  // K4a: an answer in the bar spends tokens and may read a notebook or a thread you confirmed: the window's, not a script's
  /^\/keystone(\/|$)/,
  // RP1bc: a suggested resolution sends a file's conflicting text to a model: the paired browser's, never a script's.
  /^\/repos\/[^/]+\/conflicts\/suggest\/?$/,
  // NK2a: accepting everything one run suggested is the same decision, made many times. Sending comments to an agent
  // starts a run that spends model usage. Whether an agent's edits to a notebook arrive as suggestions or directly
  // is who may write your notes: all three are yours, from this browser.
  /^\/notes\/runs\/[^/]+\/decide\/?$/,
  /^\/notes\/[^/]+\/comments\/send\/?$/,
  /^\/notebooks\/[^/]+\/note-settings\/?$/,
  // DI1: where you moved a node in a diagram is yours, from this browser; a script has no reason to move it
  /^\/diagrams\/[^/]+\/nudges\/?$/,
  // DI3: the answer to a question a run is waiting on is the person's, from this browser; a script may not answer for them
  /^\/surfaces\/[^/]+\/(answer|press)\/?$/,
  // XP7a: opening a file of A2UI into a thread, and pressing a button on a surface from outside, are the person's, from this browser
  /^\/surfaces\/(a2ui\/open|[^/]+\/a2ui\/action)\/?$/,
  // LB46: Plan and Build narrows what the gate allows, so going back to Build is the window's; a command typed after !
  // runs on this computer once the person says yes; trusting a repository's command files lets its text reach a model
  // as a prompt; a notebook's command files are prompts the lab runs: all four are the paired browser's alone.
  /^\/threads\/[^/]+\/lab-mode\/?$/,
  /^\/lab\/shell\/?$/,
  /^\/lab\/commands\/(trust|files\/.+)\/?$/,
  // NK2b: "Propose as memory" makes a proposal from a note's words, which an agent or a page may have written:
  // choosing which of them go to Memory is yours, from this browser.
  /^\/notes\/[^/]+\/memory\/?$/,
  // RP2b: linking a folder widens where agents read and write, and an offer may link on its own in Balanced and Auto;
  // bringing a download in reads Downloads: all the paired browser's, never a script's.
  /^\/notebooks\/[^/]+\/folders(\/|$)/,
  /^\/reach(\/|$)/,
  // RP2a: merging, keeping or discarding a run's worktree, and running its setup command, are your own action.
  /^\/worktrees\/[^/]+\/actions\/?$/,
  // RP2c: continuing a Claude Code session in a copy stops the old session and writes a handoff: your own action.
  /^\/worktrees\/continue-in-copy\/?$/,
  // DI3e: skipping a step of a run's plan and stopping the run at a step are the person's own, from this browser.
  /^\/surfaces\/[^/]+\/plan\/(skip|stop)\/?$/,
  // DI3f: a press on a schedule or memory card makes a standing rule or keeps a line of memory: the person's, from this
  // browser. Trying a schedule once changes nothing but reads this notebook's names, so it is the same window's too.
  /^\/surfaces\/[^/]+\/(schedule\/(preview|create|try|undo)|memory\/(keep|choose|undo)|decline)\/?$/,
];

/**
 * Deleting a notebook is the Trash's gentle path; `?contents=delete` (or the older `?sources=delete`)
 * deletes it with everything in it. That form is the paired browser's alone.
 */
const NOTEBOOK_ID = /^\/notebooks\/[^/]+\/?$/;
const bulkDelete = (q: Record<string, string | undefined> | undefined) =>
  /^delete$/i.test(q?.contents ?? '') || /^delete$/i.test(q?.sources ?? '');

/** The pairing routes, as paths under /api/v1. */
const PAIR = /^\/session\/pair\/?$/;
const PAIR_CODES = /^\/session\/pair-codes\/?$/;
/** Where the new browser asks how its own request stands: its pending cookie is the credential. */
const PAIR_STATUS = /^\/session\/pair\/status\/?$/;
/** The desktop's launcher asks for a code for its own window: the secret it handed Core at start is the credential. */
const HOST_CODES = /^\/session\/host-pair-codes\/?$/;
/** The terminal that started NVX Ancile confirms a pairing while nothing is paired: the install key is the credential. */
const TERMINAL_PAIRINGS = /^\/session\/terminal-pairings(\/|$)/;

/** Collapse the ways one path can be written, so a rule cannot be walked around with `//` or `./`. */
export function cleanPath(path: string): string {
  const p = path
    .replace(/^\/api\/v1(?=\/|$)/, '')
    .replace(/\/{2,}/g, '/')
    .replace(/\/\.(?=\/|$)/g, '');
  return p === '' ? '/' : p;
}

/**
 * What a route needs, given its method and its path (with or without the /api/v1 prefix) and, for the
 * few routes whose danger is in a query parameter, its query.
 */
export function accessFor(
  method: string,
  rawPath: string,
  query?: Record<string, string | undefined>,
): Access {
  const path = cleanPath(rawPath);
  const m = method.toUpperCase();
  if (PAIR.test(path) && m === 'GET') return 'open';
  if (PAIR_STATUS.test(path) && m === 'GET') return 'open';
  if (HOST_CODES.test(path) && m === 'POST') return 'open';
  if (PAIR_CODES.test(path) || TERMINAL_PAIRINGS.test(path)) return 'key';
  if (SESSION_ALWAYS.some((re) => re.test(path))) return 'session';
  if (isMutating(m) && SESSION_WRITES.some((re) => re.test(path))) return 'session';
  if (m === 'DELETE' && NOTEBOOK_ID.test(path) && bulkDelete(query)) return 'session';
  return 'any';
}

/** A next-page path that stays on this origin: `/` or `/something`, never `//host` or a scheme. */
export function safeNext(raw: string | undefined): string {
  if (!raw || !/^\/(?![/\\])[^\r\n\\]*$/.test(raw) || PAIR.test(cleanPath(raw.split('?')[0] ?? '')))
    return '/';
  return raw;
}
