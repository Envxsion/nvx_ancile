/**
 * ------------------------------------------------------------------
 *  Title    |  The one list of protected files
 *  Ref      |  DESIGN.md §5.3, §5.8 · docs/permissions.md (Floors in
 *           |  every preset) · security review 16 Nov, A6 (P3, P6)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Two lists had drifted: `PROTECTED` (auto/floors.ts,
 *           |  matched on a word in a shell command or a file target)
 *           |  and `PROJECT_PROTECTED` (project.ts, matched on a path
 *           |  below a project folder). Both are built here from one
 *           |  table of names, so a file that holds a key is protected
 *           |  by the same spelling everywhere.
 *  How      |  SECRET_HOLDERS is written once with `§` for a path
 *           |  separator and `¶` for the end of a name; `form()` turns
 *           |  it into the word form (`[/\\]`, `\b`) or the path form
 *           |  (`/`, `$`). PROTECTED adds NVX Ancile's own internals
 *           |  (memory, git config and hooks, /etc password files).
 *           |  PROJECT_PROTECTED adds what stays critical in a project
 *           |  folder because it runs or steers an agent later (git
 *           |  internals, CI, shell start-up files, agent files). The
 *           |  old names stay exported from their old modules.
 *  Note     |  A reader that resolves what a command opens (A2, GH1a)
 *           |  tests the resolved path against PROTECTED; this list
 *           |  does not try to see through globs or links itself.
 * ------------------------------------------------------------------
 */

/** Files that hold a key, a token or a password, wherever they sit. Shared by both lists. */
const SECRET_HOLDERS: readonly string[] = [
  // Environment files, including `.env.local` and `.envrc` (the word form has no end anchor on purpose).
  String.raw`\.env(\.[\w.-]+)?`,
  String.raw`\.envrc¶`,
  // SSH, GPG and the cloud CLIs' own folders.
  String.raw`\.ssh§`,
  String.raw`\.gnupg§`,
  String.raw`\.aws§`,
  String.raw`\.kube§`,
  String.raw`\.azure§`,
  String.raw`\.config§gcloud§`,
  String.raw`\.password-store§`,
  String.raw`id_(rsa|dsa|ecdsa|ed25519)(\.pub)?¶`,
  // Keys, certificates, keystores and password vaults by extension.
  String.raw`[\w.-]+\.(pem|key|p12|pfx|kdbx|keystore|jks|ppk)¶`,
  // Credential files by name.
  String.raw`\.netrc¶`,
  String.raw`\.npmrc¶`,
  String.raw`\.yarnrc(\.yml)?¶`,
  String.raw`\.pypirc¶`,
  String.raw`\.git-credentials¶`,
  String.raw`\.pgpass¶`,
  String.raw`\.my\.cnf¶`,
  String.raw`\.boto¶`,
  String.raw`\.s3cfg¶`,
  String.raw`\.vault-token¶`,
  String.raw`\.docker§config\.json¶`,
  // A credentials or secrets file in a structured format. The word form stops here: `secret.txt` in a test
  // fixture is not a vault, and `kubectl get secrets` is a read of a cluster. The path form (below) goes further.
  String.raw`(credentials|secrets)\.(json|ya?ml|toml|ini|env|cfg|conf|properties|xml)¶`,
];

/** NVX Ancile's own internals, matched by a word in any command or target (PROTECTED only). */
const ANCILE_INTERNALS: readonly string[] = [
  'data§memory§',
  // NK1a: the notes folder; the notes module is its only writer (and it is git: history is the undo).
  'data§notes§',
  String.raw`\.git§(config|hooks)¶`,
  String.raw`\/etc\/(shadow|sudoers|passwd)`,
];

/** What stays critical in a project folder because it runs or steers an agent later (PROJECT_PROTECTED only). */
const PROJECT_LATER: readonly string[] = [
  String.raw`\.git(/|$)`,
  String.raw`\.github/(workflows|actions)(/|$)`,
  String.raw`\.gitlab-ci\.ya?ml$`,
  String.raw`\.circleci(/|$)`,
  String.raw`\.buildkite(/|$)`,
  String.raw`azure-pipelines\.ya?ml$`,
  'jenkinsfile$',
  String.raw`\.(bashrc|bash_profile|bash_login|bash_logout|profile|zshrc|zshenv|zprofile|zlogin|kshrc|cshrc|tcshrc|inputrc)$`,
  String.raw`\.config/(fish|powershell)(/|$)`,
  String.raw`(microsoft\.)?(powershell|pwsh)_profile\.ps1$`,
  String.raw`profile\.ps1$`,
  String.raw`(claude|agents|gemini)\.md$`,
  String.raw`\.claude(/|$)`,
  String.raw`\.cursor(/|$)`,
  String.raw`\.cursorrules$`,
  String.raw`\.mcp\.json$`,
  // Any file called credential(s) or secret(s), whatever its extension (a path can be tested to its end).
  String.raw`(credentials?|secrets?)(\.[a-z0-9]+)?$`,
];

type Form = 'word' | 'path';

/** The table in one form: `§` becomes a separator, `¶` the end of a name. */
function form(entries: readonly string[], f: Form): string {
  const sep = f === 'word' ? String.raw`[/\\]` : '/';
  const end = f === 'word' ? String.raw`\b` : '$';
  return entries.map((e) => e.split('§').join(sep).split('¶').join(end)).join('|');
}

/**
 * The word form, for a shell command or a file target: a protected name after the start, a space, a
 * separator, a quote, `=` or `:`. Reads ask, writes are blocked (auto/floors.ts), and the read-only rung
 * refuses a command that names one (auto/readonly.ts).
 */
export const PROTECTED_FILES = new RegExp(
  `(^|[\\s/\\\\'"=:])(${form(SECRET_HOLDERS, 'word')}|${form(ANCILE_INTERNALS, 'word')})`,
  'i',
);

/**
 * The path form, for a path below a project folder: these never count as the workspace, so a write to one is
 * critical in every tier (project.ts projectCounts).
 */
export const PROJECT_PROTECTED_FILES = new RegExp(
  `(^|/)(${form(SECRET_HOLDERS, 'path')}|${form(ANCILE_INTERNALS, 'path')}|${PROJECT_LATER.join('|')})`,
  'i',
);
