/**
 * ------------------------------------------------------------------
 *  Title    |  The environment a command the engine starts gets
 *  Ref      |  vendor/opencode/PATCHES.md (patch 6) · services/core/src/permissions/childEnv.ts
 *  ID       |  engine
 *  Purpose  |  The engine holds two secrets it needs itself: its own server password and the gateway token.
 *           |  A command an agent runs (the shell tool, a terminal, an MCP server, a formatter, a language
 *           |  server) must see neither. Otherwise one approved command could answer the engine's own
 *           |  permission asks, or spend through Core's gateway.
 *  How      |  inheritedEnv() keeps only the names a shell, a build or a sign-in needs, from an allow-list
 *           |  that is the same list as Core's (a Core test keeps the two equal). childEnv() adds what the
 *           |  caller asks for on purpose, then drops the engine's own names and any value equal to one of
 *           |  its secrets, under whatever name it arrives. scrub() does only that last step, for a spawner
 *           |  handed a finished environment.
 *  Note     |  Every spawn in the engine goes through the spawner or Process.spawn, and both call this.
 * ------------------------------------------------------------------
 */

type Env = Record<string, string | undefined>

/**
 * Names that never reach a command from the engine's own environment: Ancile's and the launcher's, the
 * database, the service tokens, and anything named like a credential. Core's list, with `_KEY` added.
 */
export const DENIED =
  /^(ANCILE_|NVX_|PG[A-Z_]*$|POSTGRES_|DATABASE_URL$|CONTROLLER_(NODE_)?TOKEN$|AGENT_(ENGINE|GATEWAY)_TOKEN$|OPENCODE_SERVER_|.*(API_?KEY|ACCESS_KEY(_ID)?|SECRET(_KEY)?|AUTH_?TOKEN|_TOKEN|PASSWORD|PASSWD|CREDENTIALS?|PRIVATE_KEY|CLIENT_SECRET|_KEY)$)/i

/**
 * Names that no command ever gets, even when a caller names them on purpose (an MCP server's own
 * environment, a formatter's, a plugin hook). They are the launcher's and the engine's own, never a
 * person's setting. Credential-shaped names a person sets for one server (a GITHUB_TOKEN for an MCP
 * server) are not here: they pass when asked for.
 */
export const NEVER =
  /^(ANCILE_|NVX_|POSTGRES_|DATABASE_URL$|CONTROLLER_|AGENT_(ENGINE|GATEWAY)_|OPENCODE_(SERVER_|CONFIG_CONTENT$|AUTH_CONTENT$|CONSOLE_TOKEN$))/i

/** Lower-case names every command may have. The same list as services/core/src/permissions/childEnv.ts. */
export const EXACT_NAMES: readonly string[] = [
  // The path and the shell.
  "PATH",
  "PATHEXT",
  "ComSpec",
  "SystemRoot",
  "windir",
  "SystemDrive",
  "SHELL",
  "TERM",
  "COLORTERM",
  "TERM_PROGRAM",
  "TERM_PROGRAM_VERSION",
  "PWD",
  "OLDPWD",
  "SHLVL",
  "HOSTNAME",
  "COMPUTERNAME",
  "LOGNAME",
  "USER",
  "USERNAME",
  "USERDOMAIN",
  "USERDOMAIN_ROAMINGPROFILE",
  "SESSIONNAME",
  "OS",
  "NUMBER_OF_PROCESSORS",
  "PROCESSOR_ARCHITECTURE",
  "PROCESSOR_ARCHITEW6432",
  "PROCESSOR_IDENTIFIER",
  "PROCESSOR_LEVEL",
  "PROCESSOR_REVISION",
  "ProgramFiles",
  "ProgramFiles(x86)",
  "ProgramW6432",
  "ProgramData",
  "CommonProgramFiles",
  "CommonProgramFiles(x86)",
  "CommonProgramW6432",
  "PUBLIC",
  "ALLUSERSPROFILE",
  "DriverData",
  "PSModulePath",
  "MSYSTEM",
  "MSYS",
  "MINGW_PREFIX",
  "CHERE_INVOKING",
  "WT_SESSION",
  "WT_PROFILE_ID",
  "WSL_DISTRO_NAME",
  "WSL_INTEROP",
  "WSLENV",
  // Home and temp.
  "HOME",
  "USERPROFILE",
  "HOMEDRIVE",
  "HOMEPATH",
  "HOMESHARE",
  "APPDATA",
  "LOCALAPPDATA",
  "OneDrive",
  "TEMP",
  "TMP",
  "TMPDIR",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "XDG_STATE_HOME",
  "XDG_RUNTIME_DIR",
  "XDG_DATA_DIRS",
  "XDG_CONFIG_DIRS",
  "XDG_SESSION_TYPE",
  // Locale and time.
  "LANG",
  "LANGUAGE",
  "TZ",
  // The desktop session (Linux, macOS) and the ssh and gpg agents, which are the person's own.
  "DISPLAY",
  "WAYLAND_DISPLAY",
  "XAUTHORITY",
  "DBUS_SESSION_BUS_ADDRESS",
  "SSH_AUTH_SOCK",
  "SSH_AGENT_PID",
  "GPG_TTY",
  "__CF_USER_TEXT_ENCODING",
  // Proxies and certificates (both spellings: tools differ).
  "HTTP_PROXY",
  "HTTPS_PROXY",
  "NO_PROXY",
  "ALL_PROXY",
  "FTP_PROXY",
  "http_proxy",
  "https_proxy",
  "no_proxy",
  "all_proxy",
  "ftp_proxy",
  "NODE_EXTRA_CA_CERTS",
  "SSL_CERT_FILE",
  "SSL_CERT_DIR",
  "REQUESTS_CA_BUNDLE",
  "CURL_CA_BUNDLE",
  "GIT_SSL_CAINFO",
  // Editors, pagers and colour.
  "EDITOR",
  "VISUAL",
  "PAGER",
  "LESS",
  "MANPATH",
  "INFOPATH",
  "NO_COLOR",
  "FORCE_COLOR",
  "CLICOLOR",
  // Toolchains, so builds still work: JavaScript, Rust, Go, Java, Python, Ruby, .NET, C and C++, Docker.
  "NODE_OPTIONS",
  "NODE_PATH",
  "NVM_DIR",
  "NVM_BIN",
  "NVM_INC",
  "FNM_DIR",
  "FNM_MULTISHELL_PATH",
  "VOLTA_HOME",
  "PNPM_HOME",
  "NPM_CONFIG_PREFIX",
  "npm_config_prefix",
  "COREPACK_HOME",
  "BUN_INSTALL",
  "DENO_DIR",
  "DENO_INSTALL",
  "CARGO_HOME",
  "RUSTUP_HOME",
  "RUSTUP_TOOLCHAIN",
  "GOPATH",
  "GOROOT",
  "GOBIN",
  "GOMODCACHE",
  "GOCACHE",
  "GOFLAGS",
  "GOTOOLCHAIN",
  "JAVA_HOME",
  "JDK_HOME",
  "JAVA_TOOL_OPTIONS",
  "MAVEN_HOME",
  "M2_HOME",
  "GRADLE_HOME",
  "GRADLE_USER_HOME",
  "ANDROID_HOME",
  "ANDROID_SDK_ROOT",
  "PYTHONPATH",
  "PYTHONIOENCODING",
  "PYTHONUTF8",
  "PYTHONDONTWRITEBYTECODE",
  "PYENV_ROOT",
  "PYENV_SHELL",
  "VIRTUAL_ENV",
  "CONDA_PREFIX",
  "CONDA_DEFAULT_ENV",
  "CONDA_EXE",
  "UV_CACHE_DIR",
  "UV_PYTHON_INSTALL_DIR",
  "PIP_CACHE_DIR",
  "POETRY_HOME",
  "RBENV_ROOT",
  "GEM_HOME",
  "GEM_PATH",
  "BUNDLE_PATH",
  "DOTNET_ROOT",
  "DOTNET_CLI_HOME",
  "DOTNET_CLI_TELEMETRY_OPTOUT",
  "NUGET_PACKAGES",
  "VCPKG_ROOT",
  "CMAKE_PREFIX_PATH",
  "PKG_CONFIG_PATH",
  "LD_LIBRARY_PATH",
  "LIBRARY_PATH",
  "CPATH",
  "C_INCLUDE_PATH",
  "CPLUS_INCLUDE_PATH",
  "CC",
  "CXX",
  "CFLAGS",
  "CXXFLAGS",
  "LDFLAGS",
  "MAKEFLAGS",
  "VSINSTALLDIR",
  "VCINSTALLDIR",
  "VCToolsInstallDir",
  "WindowsSdkDir",
  "INCLUDE",
  "LIB",
  "LIBPATH",
  "HOMEBREW_PREFIX",
  "HOMEBREW_CELLAR",
  "HOMEBREW_REPOSITORY",
  "SDKROOT",
  "DEVELOPER_DIR",
  "MACOSX_DEPLOYMENT_TARGET",
  "DOCKER_HOST",
  "DOCKER_CONFIG",
  "DOCKER_CERT_PATH",
  "DOCKER_TLS_VERIFY",
  "AWS_PROFILE",
  "AWS_REGION",
  "AWS_DEFAULT_REGION",
  "AWS_CONFIG_FILE",
].map((name) => name.toLowerCase())

/** What only the engine adds to Core's list: the markers a script uses to tell it is run by an agent. */
export const ENGINE_NAMES: readonly string[] = ["agent", "opencode"]

/** Prefixes every command may have: locale categories and git's own switches (none of them hold a key). */
export const PREFIXES: readonly string[] = ["lc_", "git_"]

const ALLOWED = new Set([...EXACT_NAMES, ...ENGINE_NAMES])

/** Does this name pass from the engine's environment to a command? */
export function passesToChild(name: string): boolean {
  if (DENIED.test(name)) return false
  const lower = name.toLowerCase()
  return ALLOWED.has(lower) || PREFIXES.some((p) => lower.startsWith(p))
}

/** The allow-listed part of `source`: what a command inherits from the engine. */
export function inheritedEnv(source: Env = process.env): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(source)) if (typeof v === "string" && passesToChild(k)) out[k] = v
  return out
}

/** The values of the engine's own secrets, read from `source`, so a copy under another name is still caught. */
function secretValues(source: Env): Set<string> {
  const out = new Set<string>()
  for (const [k, v] of Object.entries(source))
    if (typeof v === "string" && v.length >= 8 && (NEVER.test(k) || DENIED.test(k))) out.add(v)
  return out
}

/**
 * `env` without the engine's own names and without any value equal to one of its secrets. For a caller
 * that built a whole environment itself (often by copying the engine's), which is still not trusted.
 */
export function scrub(env: Env, source: Env = process.env): Record<string, string> {
  const secrets = secretValues(source)
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(env)) {
    if (typeof v !== "string" || NEVER.test(k) || secrets.has(v)) continue
    out[k] = v
  }
  return out
}

/** The environment a command gets: what it inherits, then what the caller asks for, scrubbed. */
export function childEnv(explicit: Env = {}, source: Env = process.env): Record<string, string> {
  return scrub({ ...inheritedEnv(source), ...explicit }, source)
}

export * as ChildEnv from "./child-env"
