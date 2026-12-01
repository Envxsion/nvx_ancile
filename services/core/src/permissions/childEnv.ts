/**
 * ------------------------------------------------------------------
 *  Title    |  The environment a child process gets
 *  Ref      |  DESIGN.md §5.12 · docs/permissions.md (What a child
 *           |  sees) · security review 16 Nov, A5 and A12
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Core holds secrets: its own keys, the service tokens,
 *           |  the database password and every provider key set in
 *           |  the environment. A command an agent runs, a shell the
 *           |  person opens, an engine or Claude Code must see none of
 *           |  them. So a child's environment is an allow-list, never
 *           |  "everything minus a few names".
 *  How      |  childEnv() keeps the names a shell, a build or a sign-in
 *           |  needs (path, home, temp, locale, the system root, proxy
 *           |  and certificate variables, the common toolchain homes)
 *           |  plus the names the person adds in tools.yaml
 *           |  (child_env.pass). What the caller sets on purpose
 *           |  (NO_COLOR, an engine's own variable, the bridge token, a
 *           |  credit-mode key) passes as given. ALWAYS_OUT names never
 *           |  pass from the environment, added or not: Ancile's own,
 *           |  the service tokens, Postgres, and anything named like a
 *           |  key, token, secret or password.
 *  Note     |  Used by the terminal helper, the built-in runner, the
 *           |  engine spawner, the Claude Code CLI and bridge, and the
 *           |  git child of an automation. One list, so a new child
 *           |  cannot forget a name.
 * ------------------------------------------------------------------
 */

/**
 * Names that never reach a child from the environment, whatever the person adds: Ancile's own and the
 * launcher's, the database, the other services' tokens, and any name shaped like a credential.
 */
export const ALWAYS_OUT =
  /^(ANCILE_|NVX_|PG[A-Z_]*$|POSTGRES_|DATABASE_URL$|CONTROLLER_(NODE_)?TOKEN$|AGENT_(ENGINE|GATEWAY)_TOKEN$|OPENCODE_SERVER_PASSWORD$|.*(API_?KEY|ACCESS_KEY(_ID)?|SECRET(_KEY)?|AUTH_?TOKEN|_TOKEN|PASSWORD|PASSWD|CREDENTIALS?|PRIVATE_KEY|CLIENT_SECRET)$)/i;

/** Exact names every child may have. */
const EXACT = new Set(
  [
    // The path and the shell.
    'PATH',
    'PATHEXT',
    'ComSpec',
    'SystemRoot',
    'windir',
    'SystemDrive',
    'SHELL',
    'TERM',
    'COLORTERM',
    'TERM_PROGRAM',
    'TERM_PROGRAM_VERSION',
    'PWD',
    'OLDPWD',
    'SHLVL',
    'HOSTNAME',
    'COMPUTERNAME',
    'LOGNAME',
    'USER',
    'USERNAME',
    'USERDOMAIN',
    'USERDOMAIN_ROAMINGPROFILE',
    'SESSIONNAME',
    'OS',
    'NUMBER_OF_PROCESSORS',
    'PROCESSOR_ARCHITECTURE',
    'PROCESSOR_ARCHITEW6432',
    'PROCESSOR_IDENTIFIER',
    'PROCESSOR_LEVEL',
    'PROCESSOR_REVISION',
    'ProgramFiles',
    'ProgramFiles(x86)',
    'ProgramW6432',
    'ProgramData',
    'CommonProgramFiles',
    'CommonProgramFiles(x86)',
    'CommonProgramW6432',
    'PUBLIC',
    'ALLUSERSPROFILE',
    'DriverData',
    'PSModulePath',
    'MSYSTEM',
    'MSYS',
    'MINGW_PREFIX',
    'CHERE_INVOKING',
    'WT_SESSION',
    'WT_PROFILE_ID',
    'WSL_DISTRO_NAME',
    'WSL_INTEROP',
    'WSLENV',
    // Home and temp.
    'HOME',
    'USERPROFILE',
    'HOMEDRIVE',
    'HOMEPATH',
    'HOMESHARE',
    'APPDATA',
    'LOCALAPPDATA',
    'OneDrive',
    'TEMP',
    'TMP',
    'TMPDIR',
    'XDG_CONFIG_HOME',
    'XDG_DATA_HOME',
    'XDG_CACHE_HOME',
    'XDG_STATE_HOME',
    'XDG_RUNTIME_DIR',
    'XDG_DATA_DIRS',
    'XDG_CONFIG_DIRS',
    'XDG_SESSION_TYPE',
    // Locale and time.
    'LANG',
    'LANGUAGE',
    'TZ',
    // The desktop session (Linux, macOS) and the ssh and gpg agents, which are the person's own.
    'DISPLAY',
    'WAYLAND_DISPLAY',
    'XAUTHORITY',
    'DBUS_SESSION_BUS_ADDRESS',
    'SSH_AUTH_SOCK',
    'SSH_AGENT_PID',
    'GPG_TTY',
    '__CF_USER_TEXT_ENCODING',
    // Proxies and certificates (both spellings: tools differ).
    'HTTP_PROXY',
    'HTTPS_PROXY',
    'NO_PROXY',
    'ALL_PROXY',
    'FTP_PROXY',
    'http_proxy',
    'https_proxy',
    'no_proxy',
    'all_proxy',
    'ftp_proxy',
    'NODE_EXTRA_CA_CERTS',
    'SSL_CERT_FILE',
    'SSL_CERT_DIR',
    'REQUESTS_CA_BUNDLE',
    'CURL_CA_BUNDLE',
    'GIT_SSL_CAINFO',
    // Editors, pagers and colour.
    'EDITOR',
    'VISUAL',
    'PAGER',
    'LESS',
    'MANPATH',
    'INFOPATH',
    'NO_COLOR',
    'FORCE_COLOR',
    'CLICOLOR',
    // Toolchains, so builds still work: JavaScript, Rust, Go, Java, Python, Ruby, .NET, C and C++, Docker.
    'NODE_OPTIONS',
    'NODE_PATH',
    'NVM_DIR',
    'NVM_BIN',
    'NVM_INC',
    'FNM_DIR',
    'FNM_MULTISHELL_PATH',
    'VOLTA_HOME',
    'PNPM_HOME',
    'NPM_CONFIG_PREFIX',
    'npm_config_prefix',
    'COREPACK_HOME',
    'BUN_INSTALL',
    'DENO_DIR',
    'DENO_INSTALL',
    'CARGO_HOME',
    'RUSTUP_HOME',
    'RUSTUP_TOOLCHAIN',
    'GOPATH',
    'GOROOT',
    'GOBIN',
    'GOMODCACHE',
    'GOCACHE',
    'GOFLAGS',
    'GOTOOLCHAIN',
    'JAVA_HOME',
    'JDK_HOME',
    'JAVA_TOOL_OPTIONS',
    'MAVEN_HOME',
    'M2_HOME',
    'GRADLE_HOME',
    'GRADLE_USER_HOME',
    'ANDROID_HOME',
    'ANDROID_SDK_ROOT',
    'PYTHONPATH',
    'PYTHONIOENCODING',
    'PYTHONUTF8',
    'PYTHONDONTWRITEBYTECODE',
    'PYENV_ROOT',
    'PYENV_SHELL',
    'VIRTUAL_ENV',
    'CONDA_PREFIX',
    'CONDA_DEFAULT_ENV',
    'CONDA_EXE',
    'UV_CACHE_DIR',
    'UV_PYTHON_INSTALL_DIR',
    'PIP_CACHE_DIR',
    'POETRY_HOME',
    'RBENV_ROOT',
    'GEM_HOME',
    'GEM_PATH',
    'BUNDLE_PATH',
    'DOTNET_ROOT',
    'DOTNET_CLI_HOME',
    'DOTNET_CLI_TELEMETRY_OPTOUT',
    'NUGET_PACKAGES',
    'VCPKG_ROOT',
    'CMAKE_PREFIX_PATH',
    'PKG_CONFIG_PATH',
    'LD_LIBRARY_PATH',
    'LIBRARY_PATH',
    'CPATH',
    'C_INCLUDE_PATH',
    'CPLUS_INCLUDE_PATH',
    'CC',
    'CXX',
    'CFLAGS',
    'CXXFLAGS',
    'LDFLAGS',
    'MAKEFLAGS',
    'VSINSTALLDIR',
    'VCINSTALLDIR',
    'VCToolsInstallDir',
    'WindowsSdkDir',
    'INCLUDE',
    'LIB',
    'LIBPATH',
    'HOMEBREW_PREFIX',
    'HOMEBREW_CELLAR',
    'HOMEBREW_REPOSITORY',
    'SDKROOT',
    'DEVELOPER_DIR',
    'MACOSX_DEPLOYMENT_TARGET',
    'DOCKER_HOST',
    'DOCKER_CONFIG',
    'DOCKER_CERT_PATH',
    'DOCKER_TLS_VERIFY',
    'AWS_PROFILE',
    'AWS_REGION',
    'AWS_DEFAULT_REGION',
    'AWS_CONFIG_FILE',
  ].map((k) => k.toLowerCase()),
);

/** Prefixes every child may have: locale categories and git's own switches (none of them hold a key). */
const PREFIXES = ['LC_', 'GIT_'].map((p) => p.toLowerCase());

/**
 * The two lists, lower case, for a test: the lab engine runs commands an agent chose and keeps its own copy of
 * this allow-list (vendor/opencode/packages/core/src/child-env.ts); a test holds the two equal.
 */
export const CHILD_ENV_EXACT: ReadonlySet<string> = EXACT;
export const CHILD_ENV_PREFIXES: readonly string[] = PREFIXES;

/**
 * What Claude Code reads from its environment, from its public settings page: its configuration directory
 * and its own switches. No `ANTHROPIC_*` name at all (CR1): `ANTHROPIC_API_KEY`, `ANTHROPIC_AUTH_TOKEN` and
 * `CLAUDE_CODE_OAUTH_TOKEN` would move a plan session off the plan login, and `ANTHROPIC_BASE_URL` would
 * move it off Anthropic. A credit-mode session is handed its key by `claudecode/live.ts` on purpose, which
 * is the only way a key reaches it. The model is Ancile's choice, not the shell's.
 */
export const CLAUDE_CODE_ENV: readonly string[] = [
  'CLAUDE_CONFIG_DIR',
  'CLAUDE_CODE_MAX_OUTPUT_TOKENS',
  'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
  'CLAUDE_CODE_IDE_SKIP_AUTO_INSTALL',
  'DISABLE_TELEMETRY',
  'DISABLE_ERROR_REPORTING',
  'DISABLE_AUTOUPDATER',
  'DISABLE_COST_WARNINGS',
  'DISABLE_NON_ESSENTIAL_MODEL_CALLS',
  'MAX_THINKING_TOKENS',
  'MCP_TIMEOUT',
  'MCP_TOOL_TIMEOUT',
  'BASH_DEFAULT_TIMEOUT_MS',
  'BASH_MAX_TIMEOUT_MS',
  'BASH_MAX_OUTPUT_LENGTH',
];

/** Does this name pass from the environment to a child? `pass` is what the person (or a caller) added. */
export function passesToChild(name: string, pass: readonly string[] = []): boolean {
  if (ALWAYS_OUT.test(name)) return false;
  const lower = name.toLowerCase();
  if (EXACT.has(lower)) return true;
  if (PREFIXES.some((p) => lower.startsWith(p))) return true;
  return pass.some((p) => p.toLowerCase() === lower);
}

export interface ChildEnvOptions {
  /** Names the person or the caller adds to the list (tools.yaml child_env.pass, Claude Code's names). */
  pass?: readonly string[];
  /** What the caller sets on purpose: passes as given, over the environment. */
  extra?: Record<string, string | undefined>;
}

/** The environment a child gets: the allow-listed part of `base`, then `extra`. */
export function childEnv(
  base: Record<string, string | undefined>,
  opts: ChildEnvOptions = {},
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(base))
    if (typeof v === 'string' && passesToChild(k, opts.pass)) out[k] = v;
  for (const [k, v] of Object.entries(opts.extra ?? {})) if (typeof v === 'string') out[k] = v;
  return out;
}

/** Every name in `base` the allow-list drops, set to undefined: for a spawner that merges over process.env. */
export function droppedFromChild(
  base: Record<string, string | undefined>,
  pass: readonly string[] = [],
): Record<string, undefined> {
  const out: Record<string, undefined> = {};
  for (const k of Object.keys(base)) if (!passesToChild(k, pass)) out[k] = undefined;
  return out;
}

/** The names the person added (tools.yaml child_env.pass), set once at start; empty until then. */
let added: readonly string[] = [];
export function configureChildEnvPass(names: readonly string[]): void {
  added = names.filter((n) => !ALWAYS_OUT.test(n));
}
export const childEnvPass = (): readonly string[] => added;
