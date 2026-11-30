/**
 * ------------------------------------------------------------------
 *  Title    |  Keystone nicknames
 *  Ref      |  K2a §1 · research/quick-search.md (ranking)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The other names people use for things: "cc" for Claude
 *           |  Code, "prefs" for settings, "convo" for a thread, "dark
 *           |  mode" for Night. A query word that is a nickname also
 *           |  matches what it stands for.
 *  How      |  Plain data, lower case. A key is one word or a short
 *           |  phrase; each value is one or more phrases that the
 *           |  matcher looks for in a result's title and words.
 *  Note     |  Kept small and boring on purpose: a nickname that
 *           |  could mean two unrelated things does not go in.
 * ------------------------------------------------------------------
 */

export const NICKNAMES: Readonly<Record<string, readonly string[]>> = {
  cc: ['claude code'],
  claudecode: ['claude code'],
  prefs: ['settings'],
  preferences: ['settings'],
  options: ['settings'],
  config: ['settings'],
  setup: ['settings', 'setup'],
  convo: ['thread'],
  conversation: ['thread'],
  chat: ['thread'],
  chats: ['threads'],
  msg: ['message'],
  msgs: ['messages'],
  nb: ['notebook'],
  project: ['notebook'],
  kb: ['knowledge'],
  docs: ['guide', 'sources'],
  manual: ['guide'],
  help: ['guide'],
  llm: ['model'],
  llms: ['models'],
  ai: ['model'],
  gpu: ['compute', 'node'],
  pod: ['node', 'runpod'],
  term: ['terminal'],
  shell: ['terminal'],
  console: ['terminal'],
  cli: ['terminal'],
  cmd: ['command', 'terminal'],
  perms: ['permissions'],
  perm: ['permissions'],
  cron: ['automation'],
  automations: ['automation'],
  jobs: ['automation'],
  mem: ['memory'],
  bin: ['recently deleted'],
  trash: ['recently deleted'],
  recycle: ['recently deleted'],
  undelete: ['recently deleted'],
  spend: ['usage', 'cost'],
  billing: ['usage', 'cost'],
  money: ['usage', 'cost'],
  bill: ['usage', 'cost'],
  hotkeys: ['shortcuts'],
  keybindings: ['shortcuts'],
  keys: ['shortcuts'],
  fc: ['fact check'],
  factcheck: ['fact check'],
  repo: ['repository'],
  repos: ['repositories'],
  pr: ['pull request'],
  img: ['image'],
  pic: ['image'],
  dark: ['night'],
  'dark mode': ['night', 'theme'],
  light: ['day'],
  'light mode': ['day', 'theme'],
  zen: ['focus mode'],
  sidebar: ['sidebar', 'rail'],
  'side panel': ['side panel', 'drawer'],
  logs: ['logs'],
  traces: ['traces', 'runs'],
  gpt: ['openai'],
  chatgpt: ['openai'],
  gemini: ['google'],
};

/** What a nickname stands for, or nothing. `q` is already lower case and trimmed. */
export function expand(q: string): readonly string[] {
  // Own keys only: "constructor" and "toString" are names on every object, not nicknames.
  return Object.hasOwn(NICKNAMES, q) ? (NICKNAMES[q] ?? []) : [];
}
