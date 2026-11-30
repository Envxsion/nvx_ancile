/**
 * ------------------------------------------------------------------
 *  Title    |  Engine errors (Agent Client Protocol)
 *  Ref      |  docs/errors.md (Engines) · docs/engines.md · EH1a
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Every error an engine can show, in words that say what
 *           |  happened and what to do. Nothing here names a key or a
 *           |  sign-in: the engine keeps its own.
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';

/** "Anthropic", "Anthropic and OpenAI", "RunPod, Hopscotch and Moonshot". */
const listWords = (names: string[]) =>
  names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

export const engineErrors = {
  unknown: (id: string) =>
    new AncileError({
      code: 'engine.unknown',
      title: `There is no engine called ${id}`,
      hint: 'Open Settings, Models, Engines to see the engines NVX Ancile can use.',
      status: 404,
      errorClass: 'permanent',
    }),

  notInstalled: (name: string, command: string) =>
    new AncileError({
      code: 'engine.not_installed',
      title: `${name} is not installed on this computer`,
      hint: `Press Install in Settings, Models, Engines, or install it yourself and press Check again. NVX Ancile starts it with: ${command}`,
      status: 409,
      errorClass: 'permanent',
    }),

  needsNode: (name: string, need: string, have: string | null) =>
    new AncileError({
      code: 'engine.needs_node',
      title: `${name} needs Node ${need} or newer. This computer has ${have ?? 'none that NVX Ancile can find'}.`,
      hint: 'Install a newer Node from nodejs.org (or with your version manager) so that `node` on your PATH is new enough, then press Check again.',
      status: 409,
      errorClass: 'permanent',
    }),

  notPinned: (name: string) =>
    new AncileError({
      code: 'engine.version_not_pinned',
      title: `${name} has no tested version yet`,
      hint: 'NVX Ancile only runs an engine at a version whose protocol it has checked. Wait for an update that pins one.',
      status: 409,
      errorClass: 'permanent',
    }),

  wrongVersion: (name: string, have: string | null, pin: string) =>
    new AncileError({
      code: 'engine.wrong_version',
      title: `${name} ${have ?? 'here'} is not the version NVX Ancile has tested`,
      hint: `NVX Ancile has checked ${name} ${pin}. Install that version from Settings, Models, Engines. The engine stays paused so a changed protocol cannot break a thread.`,
      status: 409,
      errorClass: 'permanent',
    }),

  againstTerms: (name: string, maker: string) =>
    new AncileError({
      code: 'engine.against_terms',
      title: `${maker}'s terms do not allow other apps to use ${name}`,
      hint: 'It is off. You can still choose Use anyway in Settings, Models, Engines, after reading what the maker says. Your account is at risk if you do.',
      status: 403,
      errorClass: 'permanent',
    }),

  needsConfirmation: (name: string, maker: string) =>
    new AncileError({
      code: 'engine.needs_confirmation',
      title: `${maker}'s terms for ${name} are unclear`,
      hint: "Read the maker's own words in Settings, Models, Engines and confirm once to use it.",
      status: 403,
      errorClass: 'permanent',
    }),

  signedOut: (name: string) =>
    new AncileError({
      code: 'engine.signed_out',
      title: `${name} is not signed in`,
      hint: `Press Sign in on its card in Settings, Models, Engines. ${name} keeps the sign-in; NVX Ancile never sees it.`,
      status: 409,
      errorClass: 'permanent',
    }),

  crashed: (name: string, detail?: string) =>
    new AncileError({
      code: 'engine.crashed',
      title: `${name} stopped while it was answering`,
      hint: 'Nothing it had started is lost from the record. Send the message again to start a new session with it.',
      status: 502,
      errorClass: 'transient',
      retryable: true,
      ...(detail && { detail: detail.slice(0, 500) }),
    }),

  protocol: (name: string, what: string) =>
    new AncileError({
      code: 'engine.protocol',
      title: `${name} sent something NVX Ancile does not understand`,
      hint: 'Its protocol may have changed. Check Settings, Models, Engines for the version NVX Ancile has tested.',
      status: 502,
      errorClass: 'permanent',
      detail: what.slice(0, 500),
    }),

  stoppedTooSlowly: (name: string) =>
    new AncileError({
      code: 'engine.stop_slow',
      title: `${name} did not stop when asked`,
      hint: 'NVX Ancile closed it. Anything it had already changed on disk stays changed; the thread shows what.',
      status: 504,
      errorClass: 'transient',
    }),

  installFailed: (name: string, why: string) =>
    new AncileError({
      code: 'engine.install_failed',
      title: `${name} did not install`,
      hint: 'Check this computer can reach the maker, then try again, or install it yourself and press Check again.',
      status: 502,
      errorClass: 'transient',
      retryable: true,
      detail: why.slice(0, 500),
    }),

  signInFailed: (name: string, why: string) =>
    new AncileError({
      code: 'engine.sign_in_failed',
      title: `${name} could not start its sign-in`,
      hint: `Run the engine's own sign-in in a terminal, then press Check again.`,
      status: 502,
      errorClass: 'transient',
      retryable: true,
      detail: why.slice(0, 500),
    }),

  /** EH1b: the engine lists no sign-in NVX Ancile can start, and its maker documents no command to run. */
  signInUnavailable: (name: string, docs: string) =>
    new AncileError({
      code: 'engine.sign_in_unavailable',
      title: `${name} has no sign-in NVX Ancile can start`,
      hint: `Sign in the way its maker's guide says (${docs}), then press Check again.`,
      status: 409,
      errorClass: 'permanent',
    }),

  /** EH1c: the engine's program changed under its adapter (another version than the pin answered). */
  versionChanged: (name: string, found: string, pin: string) =>
    new AncileError({
      code: 'engine.version_changed',
      title: `${name} changed to ${found} under NVX Ancile, which has tested ${pin}`,
      hint: `It is paused so it cannot misbehave in a thread. Install ${pin} from Settings, Models, Engines, or wait for an NVX Ancile update that tests ${found}, then press Check again.`,
      status: 409,
      errorClass: 'permanent',
    }),

  noFiles: (name: string) =>
    new AncileError({
      code: 'engine.no_attachments',
      title: `${name} reads files from its folder, so files cannot be attached to a message`,
      hint: "Put the file in the thread's folder and ask about it by name, or send the message to a model that takes attachments.",
      status: 422,
      errorClass: 'permanent',
    }),

  /** GH1d: a stored key was chosen for an engine that takes none from NVX Ancile. */
  keyUnsupported: (name: string) =>
    new AncileError({
      code: 'engine.key_unsupported',
      title: `${name} does not take a stored key`,
      hint: `It signs in with its own program. Press Sign in on its card in Settings, Models, Engines.`,
      status: 400,
      errorClass: 'permanent',
    }),

  /** GH1d: the key chosen is not one this engine's catalogue entry says it can use. */
  keyWrongKind: (name: string, chosen: string, fits: string[]) =>
    new AncileError({
      code: 'engine.key_wrong_kind',
      title: `${name} cannot use a ${chosen} key`,
      hint: `It takes a ${fits.join(' or ')} key. Choose that one on its card, or add it in Settings, API keys.`,
      status: 400,
      errorClass: 'permanent',
    }),

  /** GH1d: the key chosen is not saved (it was removed, or never added). */
  keyNotSaved: (chosen: string) =>
    new AncileError({
      code: 'engine.key_not_saved',
      title: `There is no saved ${chosen} key`,
      hint: 'Add it in Settings, API keys, then choose it again. Nothing is handed to the engine until you do.',
      status: 409,
      errorClass: 'permanent',
    }),

  /** GH1f: a saved key whose provider this engine has no known variable for. Names only, never a value. */
  keyNoVariable: (name: string, chosen: string[]) =>
    new AncileError({
      code: 'engine.key_no_variable',
      title: `NVX Ancile does not know how to give ${name} your ${listWords(chosen)} ${chosen.length === 1 ? 'key' : 'keys'}`,
      hint: `${name} documents no variable for ${chosen.length === 1 ? 'that key' : 'those keys'}, so nothing is handed over. Choose keys from providers ${name} supports, or set ${chosen.length === 1 ? 'it' : 'them'} up inside ${name}.`,
      status: 400,
      errorClass: 'permanent',
    }),

  /** GH1f: more than one key chosen for an engine that uses one provider. */
  keyTooMany: (name: string, fits: string[]) =>
    new AncileError({
      code: 'engine.key_too_many',
      title: `${name} takes one key`,
      hint: `Choose a single ${fits.join(' or ')} key on its card, or turn it off.`,
      status: 400,
      errorClass: 'permanent',
    }),

  offlineFolder: (cwd: string) =>
    new AncileError({
      code: 'engine.folder_missing',
      title: 'The folder for this thread is gone',
      hint: `${cwd} is not there any more. Choose another folder for the thread, or send the message in a new thread.`,
      status: 409,
      errorClass: 'permanent',
    }),
};
