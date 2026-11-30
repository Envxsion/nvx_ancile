// =============================================================================
//  Preset: Balanced (default).
//  Reads are automatic, writes inside the workspace ask once per pattern with
//  notebook scope suggested, network reads ask once per host, and anything
//  destructive asks every time. Most of that comes from tool tiers in
//  config/tools.yaml; this file only adds what tiers cannot express.
// =============================================================================

// Shell commands that only read are still gated, never auto; anything with
// sudo, rm, a recursive delete, a script piped into a shell, or git clean is
// critical. `resource.cmd` is the command in lower case, because cmd and
// PowerShell ignore letter case and Cedar's `like` does not. A word such as
// `rm ` counts only where a command word can start (the start of the text, or
// after a space, `;`, `&`, `|` or `(`), so "confirm ", "inform " and
// "platform " in a commit message do not match.
@id("balanced.shell-dangerous")
@escalate("critical")
permit (principal, action == Ancile::Action::"shell.exec", resource)
when {
  resource.cmd like "*sudo*" ||
  // POSIX and PowerShell delete: rm, rmdir /s, rd /s, del /s, Remove-Item -Recurse.
  resource.cmd like "rm *" || resource.cmd like "* rm *" || resource.cmd like "*;rm *" ||
  resource.cmd like "*&rm *" || resource.cmd like "*|rm *" || resource.cmd like "*(rm *" ||
  resource.cmd like "rmdir /s*" || resource.cmd like "* rmdir /s*" || resource.cmd like "*&rmdir /s*" ||
  resource.cmd like "rd /s*" || resource.cmd like "* rd /s*" || resource.cmd like "*&rd /s*" ||
  resource.cmd like "del /s*" || resource.cmd like "* del /s*" || resource.cmd like "*&del /s*" ||
  resource.cmd like "*remove-item*-recurse*" ||
  // A script piped into a shell: sh, bash, iex, Invoke-Expression, or curl ... |.
  resource.cmd like "*| sh*" || resource.cmd like "*|sh*" ||
  resource.cmd like "*| bash*" || resource.cmd like "*|bash*" ||
  resource.cmd like "*| iex*" || resource.cmd like "*|iex*" ||
  resource.cmd like "*invoke-expression*" ||
  resource.cmd like "*curl*|*" ||
  // Throws away untracked files.
  resource.cmd like "*git clean -*f*"
};
