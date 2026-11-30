/**
 * ------------------------------------------------------------------
 *  Title    |  The floor on environment names
 *  Ref      |  EH1e · docs/plugins.md
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Names an MCP server's settings may never set, because
 *           |  they hijack the system (PATH, LD_PRELOAD, DYLD_*,
 *           |  NODE_OPTIONS and the family around them).
 *  How      |  One list. The contract checks it where a request is
 *           |  parsed; Core checks it again where a server's settings
 *           |  are saved and where its environment is built, so a
 *           |  server in config/mcp.yaml or one copied from another
 *           |  app is held to it too.
 * ------------------------------------------------------------------
 */

/** Names that change how programs start, where they look for code or which program runs. Upper-cased. */
const HIJACK_EXACT = new Set([
  'PATH',
  'PATHEXT',
  'LD_PRELOAD',
  'LD_LIBRARY_PATH',
  'LD_AUDIT',
  'LD_DEBUG',
  'LD_ASSUME_KERNEL',
  'LD_BIND_NOW',
  'NODE_OPTIONS',
  'NODE_PATH',
  'NODE_TLS_REJECT_UNAUTHORIZED',
  'NODE_REPL_EXTERNAL_MODULE',
  'NPM_CONFIG_PREFIX',
  'NPM_CONFIG_USERCONFIG',
  'NPM_CONFIG_GLOBALCONFIG',
  'NPM_CONFIG_REGISTRY',
  'PYTHONPATH',
  'PYTHONHOME',
  'PYTHONSTARTUP',
  'PYTHONINSPECT',
  'PYTHONUSERBASE',
  'PYTHONEXECUTABLE',
  'PYTHONBREAKPOINT',
  'UV_PYTHON',
  'UV_INDEX_URL',
  'UV_EXTRA_INDEX_URL',
  'UV_DEFAULT_INDEX',
  'PIP_INDEX_URL',
  'PIP_EXTRA_INDEX_URL',
  'PERL5OPT',
  'PERL5LIB',
  'PERLLIB',
  'RUBYOPT',
  'RUBYLIB',
  'JAVA_TOOL_OPTIONS',
  '_JAVA_OPTIONS',
  'JDK_JAVA_OPTIONS',
  'CLASSPATH',
  'BASH_ENV',
  'ENV',
  'IFS',
  'PROMPT_COMMAND',
  'PS4',
  'SHELLOPTS',
  'BASHOPTS',
  'GLOBIGNORE',
  'CDPATH',
  'GIT_SSH_COMMAND',
  'GIT_SSH',
  'GIT_EXEC_PATH',
  'GIT_ASKPASS',
  'GIT_CONFIG_GLOBAL',
  'GIT_CONFIG_SYSTEM',
  'GIT_PROXY_COMMAND',
  'SSH_ASKPASS',
  'COMSPEC',
  'SYSTEMROOT',
  'WINDIR',
  'SHELL',
  'MANPATH',
  'GCONV_PATH',
  'LOCPATH',
  'HOSTALIASES',
  'RESOLV_HOST_CONF',
  'MALLOC_CHECK_',
  'MALLOC_PERTURB_',
  'GLIBC_TUNABLES',
]);

/** Families that are refused whole: DYLD_*, LD_*, and the loader's own prefixes. */
const HIJACK_PREFIXES = ['DYLD_', 'LD_', 'BASH_FUNC_'];

/**
 * True when an environment name would hijack the system: change which program runs, what it loads,
 * or where it looks for code. Compared in upper case, so `path` on Windows
 * and `Path` are refused as `PATH` is.
 */
export function isHijackingEnvName(name: string): boolean {
  const n = name.trim().toUpperCase();
  if (!n) return false;
  return HIJACK_EXACT.has(n) || HIJACK_PREFIXES.some((p) => n.startsWith(p));
}

/** Why a name is refused, in the words the person reads. */
export const hijackReason = (name: string) =>
  `${name} changes how programs on this computer start or what code they load, so NVX Ancile will not set it for a server.`;
