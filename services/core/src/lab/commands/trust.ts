/**
 * ------------------------------------------------------------------
 *  Title    |  Trust for a repository's command files
 *  Ref      |  ROADMAP LB6 · GH1c (folder trust) · docs/lab.md (Command files)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A repository's .ancile/commands/*.md are its author's
 *           |  words, and a command expands to a prompt for the lab,
 *           |  which can edit files and ask to run commands. So they
 *           |  are listed but not used until the person has looked at
 *           |  them and said yes, once, to the files as they are.
 *  How      |  The yes is pinned by a hash of every command file's
 *           |  name and text (the same hashing GH1c uses for a
 *           |  folder's Claude Code settings), kept in the settings
 *           |  store under lab.command_trust by the folder's key:
 *           |  hashes and dates only. A changed file is untrusted
 *           |  again; a yes to an older list is refused. And where the
 *           |  folder's own Claude Code settings are waiting on a yes
 *           |  under GH1c (hooks, servers: code the folder wants to
 *           |  run), the folder is not trusted yet, so its commands
 *           |  are not either: the state is `settings_untrusted`.
 *  Note     |  Nothing here writes a record by itself: only
 *           |  POST /lab/commands/trust does, from the paired window.
 * ------------------------------------------------------------------
 */

import { AncileError, type LabCommandTrust } from '@nvx/contracts';
import { type ClaudeCodeFolderTrust, folderKey, hashOf } from '../../claudecode/folder-trust';
import type { SettingsStore } from '../../settings';

export const COMMAND_TRUST_SETTING = 'lab.command_trust';

interface Record_ {
  hash: string;
  trusted_at: string;
}

const err = (code: string, title: string, hint: string) =>
  new AncileError({ code, title, hint, status: 409, errorClass: 'permanent' });

export class CommandTrust {
  constructor(
    private readonly deps: {
      settings: SettingsStore;
      folderTrust: Pick<ClaudeCodeFolderTrust, 'read'>;
      now?: () => Date;
    },
  ) {}

  /** Where the folder stands, for the files it has now (`files`: name and text of each command file). */
  async read(root: string, files: { name: string; text: string }[]): Promise<LabCommandTrust> {
    if (!files.length) return { state: 'none', hash: null, files: [] };
    const hash = hashOf(files);
    const names = files.map((f) => f.name);
    const settings = await this.deps.folderTrust.read(root).catch(() => null);
    if (settings && (settings.state === 'untrusted' || settings.state === 'changed'))
      return { state: 'settings_untrusted', hash, files: names };
    const rec = (await this.records())[folderKey(root)];
    if (rec?.hash === hash) return { state: 'trusted', hash, files: names };
    return { state: rec ? 'changed' : 'untrusted', hash, files: names };
  }

  /** The person trusts the command files as they saw them. `hash` must be the one they looked at. */
  async trust(root: string, files: { name: string; text: string }[], hash: string): Promise<LabCommandTrust> {
    const now = await this.read(root, files);
    if (now.state === 'none')
      throw err(
        'lab.command_nothing_to_trust',
        'This repository has no command files',
        'Nothing was changed. Add Markdown files to .ancile/commands/ to offer commands.',
      );
    if (now.state === 'settings_untrusted')
      throw err(
        'lab.command_folder_untrusted',
        "This folder's Claude Code settings are not trusted yet",
        'It has hooks or servers of its own that wait for your yes. Trust the folder in a Claude Code thread first, then trust its commands.',
      );
    if (now.hash !== hash)
      throw err(
        'lab.command_changed',
        "This folder's command files changed since you looked",
        'Read the new list, then trust the commands again.',
      );
    const records = await this.records();
    await this.deps.settings.set(COMMAND_TRUST_SETTING, {
      ...records,
      [folderKey(root)]: { hash, trusted_at: (this.deps.now?.() ?? new Date()).toISOString() },
    });
    return { ...now, state: 'trusted' };
  }

  private async records(): Promise<Record<string, Record_>> {
    const raw = await this.deps.settings.get<Record<string, Record_>>(COMMAND_TRUST_SETTING);
    return raw && typeof raw === 'object' ? raw : {};
  }
}
