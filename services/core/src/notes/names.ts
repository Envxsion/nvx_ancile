/**
 * ------------------------------------------------------------------
 *  Title    |  Note file and folder names
 *  Ref      |  NK1a (Windows file names and letter case)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  A note is a file named after its title, with its id on
 *           |  the end: `meeting-notes--not_01J….md`. The words make
 *           |  the folder readable in Obsidian or Explorer; the id
 *           |  makes the name unique and means a file renamed or moved
 *           |  by hand is still found.
 *  How      |  A title becomes a lower-case slug that Windows accepts:
 *           |  none of < > : " / \ | ? * or control characters, no
 *           |  device names (CON, NUL, COM1 …), no trailing dot or
 *           |  space, at most 60 characters. Two titles that differ
 *           |  only in letter case cannot clash, because the ids
 *           |  differ. The notebook folder is its slug, made safe the
 *           |  same way.
 *  Note     |  Keep the whole name under 120 characters so a deep
 *           |  folder stays inside Windows' 260-character path limit.
 * ------------------------------------------------------------------
 */

const DEVICE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const SLUG_MAX = 60;
const ID_IN_NAME = /--(not_[A-Za-z0-9]+)\.md$/;

/** One path segment Windows accepts: lower case, words joined with hyphens, never a device name. */
export function safeSegment(text: string, fallback: string): string {
  const slug = text
    .normalize('NFKC')
    // Control characters and the characters Windows reserves, and any run of spaces or dots, become one hyphen.
    // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are exactly what is removed
    .replace(/[\u0000-\u001f<>:"/\\|?*\s]+/gu, '-')
    .replace(/\.{2,}/g, '-')
    .toLowerCase()
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/^[-.]+|[-.]+$/g, '');
  const base = slug || fallback;
  // `aux.txt` is a device on Windows: the part before the first dot decides.
  return DEVICE.test(base.split('.')[0] ?? '') ? `_${base}` : base;
}

/** `<slug>--<id>.md`. */
export function noteFileName(title: string, id: string): string {
  return `${safeSegment(title, 'untitled')}--${id.replace(/[^A-Za-z0-9_]/g, '')}.md`;
}

/** The id a file name carries, or null for a file that is not one of ours. */
export function idFromFileName(name: string): string | null {
  return ID_IN_NAME.exec(name)?.[1] ?? null;
}

/** A notebook's folder: its slug, made safe; a notebook with no usable slug gets one from its id. */
export function folderName(slug: string, notebookId: string): string {
  return safeSegment(slug, `notebook-${notebookId}`);
}
