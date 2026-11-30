/**
 * ------------------------------------------------------------------
 *  Title    |  Code intelligence errors
 *  Ref      |  CD1a · docs/errors.md (code.*)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Every way a `code_*` call or a language server can fail,
 *           |  as an AncileError with a title that says what happened
 *           |  and a hint that says what to do. The codes are in
 *           |  docs/fragments/errors/cd1a-code-intel.md.
 *  How      |  One factory per failure; callers throw the result.
 *  Note     |  A server that is slow, off or crashed is not an error
 *           |  for an agent: the tools answer from a text search and
 *           |  say so (service.ts). These errors are for a call that
 *           |  cannot be answered at all.
 * ------------------------------------------------------------------
 */

import { AncileError } from '@nvx/contracts';

export const codeErrors = {
  timedOut: (server: string, what: string, ms: number) =>
    new AncileError({
      code: 'code.timed_out',
      title: `The ${server} language server did not answer ${what}`,
      hint: 'Try again in a moment, or search the files with fs_list and fs_read. A large project can take a while to load the first time.',
      status: 504,
      errorClass: 'transient',
      retryable: true,
      detail: `No answer within ${Math.round(ms / 100) / 10} seconds.`,
    }),
  crashed: (server: string, detail?: string) =>
    new AncileError({
      code: 'code.server_crashed',
      title: `The ${server} language server stopped`,
      hint: 'NVX Ancile starts it again once. If it stops again, Settings, Code intelligence shows it as crashed; turn it off and on to try again.',
      status: 502,
      errorClass: 'transient',
      retryable: true,
      ...(detail && { detail: detail.slice(0, 300) }),
    }),
  serverError: (server: string, message: string) =>
    new AncileError({
      code: 'code.server_error',
      title: `The ${server} language server could not do that`,
      hint: 'Check the file and the position, or try fs_read for the plain text.',
      status: 422,
      errorClass: 'permanent',
      detail: message.slice(0, 300),
    }),
  notReady: (server: string, why: string) =>
    new AncileError({
      code: 'code.server_not_ready',
      title: `The ${server} language server is not ready`,
      hint: 'This needs the language server, and a text search cannot do it safely. Turn it on in Settings, Code intelligence, or wait until it has started.',
      status: 409,
      errorClass: 'permanent',
      detail: why.slice(0, 300),
    }),
  noProject: () =>
    new AncileError({
      code: 'code.no_project',
      title: 'This notebook has no project folder',
      hint: 'Code intelligence works inside a notebook’s project folder. Choose one for the notebook first.',
      status: 409,
      errorClass: 'permanent',
    }),
  outside: (path: string) =>
    new AncileError({
      code: 'code.outside_project',
      title: 'That file is outside the notebook’s project folder',
      hint: 'Use a path inside the project folder. Code intelligence never reads or changes files outside it.',
      status: 403,
      errorClass: 'policy',
      detail: path.slice(0, 300),
    }),
  unsupported: (path: string) =>
    new AncileError({
      code: 'code.unsupported_file',
      title: 'No language server covers that kind of file',
      hint: 'The servers cover TypeScript and JavaScript, Python, Rust and Go. Use fs_read for other files.',
      status: 400,
      errorClass: 'permanent',
      detail: path.slice(0, 300),
    }),
  tooLarge: (path: string) =>
    new AncileError({
      code: 'code.file_too_large',
      title: 'That file is too large for code intelligence',
      hint: 'Files over 2 MB are skipped. Use fs_read to read part of it, or search it with a shell command.',
      status: 413,
      errorClass: 'permanent',
      detail: path.slice(0, 300),
    }),
  badPosition: (why: string) =>
    new AncileError({
      code: 'code.bad_position',
      title: 'That place is not in the file',
      hint: 'Give a 1-based line and either the symbol as it is written on that line or a 1-based column.',
      status: 400,
      errorClass: 'permanent',
      detail: why.slice(0, 300),
    }),
  fileChanged: (path: string, what = 'rename') =>
    new AncileError({
      code: 'code.file_changed',
      title: `A file changed while the ${what} was being prepared`,
      hint: `Nothing was written. Run the ${what} again so it starts from the file as it is now.`,
      status: 409,
      errorClass: 'permanent',
      detail: path.slice(0, 300),
    }),
  renameRefused: (why: string) =>
    new AncileError({
      code: 'code.rename_refused',
      title: 'The rename was not applied',
      hint: 'Nothing was written. Check the new name, or rename in smaller steps.',
      status: 409,
      errorClass: 'permanent',
      detail: why.slice(0, 300),
    }),
  badHandle: () =>
    new AncileError({
      code: 'code.bad_handle',
      title: 'That handle is not one NVX Ancile gave',
      hint: 'Use the handle from a code_definition, code_references or code_symbols answer exactly as it was given.',
      status: 400,
      errorClass: 'permanent',
    }),
  installFailed: (name: string, why: string) =>
    new AncileError({
      code: 'code.install_failed',
      title: `${name} did not install`,
      hint: 'Check this computer can reach the download, then press Turn on again. Nothing from a download that failed its check is used.',
      status: 502,
      errorClass: 'transient',
      retryable: true,
      detail: why.slice(0, 500),
    }),
  unknownServer: (id: string) =>
    new AncileError({
      code: 'code.server_unknown',
      title: 'There is no such language server',
      hint: 'The servers are typescript, python, rust and go, and ast-grep for search by structure.',
      status: 404,
      errorClass: 'permanent',
      detail: id.slice(0, 80),
    }),

  /* ---- CD1b: search and rewrite by code structure (ast-grep) --------------------------------------- */

  structureOff: () =>
    new AncileError({
      code: 'code.structure_off',
      title: 'Search by code structure is not turned on',
      hint: 'Turn on ast-grep in Settings, Extensions and automations, Code intelligence. Until then, search with fs_read and a text search.',
      status: 409,
      errorClass: 'permanent',
    }),
  badPattern: (why: string) =>
    new AncileError({
      code: 'code.bad_pattern',
      title: 'That pattern cannot be used',
      hint: 'Give code in the language, up to 2,000 characters, with $NAME for one piece of code and $$$NAME for several.',
      status: 400,
      errorClass: 'permanent',
      detail: why.slice(0, 300),
    }),
  badLanguage: (language: string) =>
    new AncileError({
      code: 'code.bad_language',
      title: 'ast-grep is not asked for that language',
      hint: 'Use one of ts, tsx, js, jsx, py, rs, go, java, c, cpp, csharp, kotlin, swift, ruby, php, html, css, json, yaml, bash, lua or scala.',
      status: 400,
      errorClass: 'permanent',
      detail: language.slice(0, 40),
    }),
  structureFailed: (why: string, hint?: string) =>
    new AncileError({
      code: 'code.structure_failed',
      title: 'ast-grep could not run that',
      hint:
        hint ??
        'A pattern must be code that parses on its own in that language: $NAME stands for one piece of code and $$$NAME for several. Check the pattern and the language.',
      status: 422,
      errorClass: 'permanent',
      detail: why.slice(0, 400),
    }),
  structureTimedOut: (ms: number) =>
    new AncileError({
      code: 'code.structure_timed_out',
      title: 'ast-grep did not answer in time',
      hint: 'Narrow the search with a path, or try again. ast-grep was stopped and nothing was changed.',
      status: 504,
      errorClass: 'transient',
      retryable: true,
      detail: `No answer within ${Math.round(ms / 100) / 10} seconds.`,
    }),
  rewriteRefused: (why: string) =>
    new AncileError({
      code: 'code.rewrite_refused',
      title: 'The rewrite was not applied',
      hint: 'Nothing was written. Narrow the pattern or the path, or change the files one at a time.',
      status: 409,
      errorClass: 'permanent',
      detail: why.slice(0, 300),
    }),
};
