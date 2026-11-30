/**
 * ------------------------------------------------------------------
 *  Title    |  File intake rules
 *  Ref      |  ROADMAP FP1 · DESIGN.md (One file picker)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What the one file picker does with whatever it is given:
 *           |  chosen files, dropped files and folders, pasted files,
 *           |  dropped or pasted links. Each file is judged on its own
 *           |  (type, size, empty, repeated) so one bad file never
 *           |  stops the rest, and every refusal names the file and
 *           |  says what to do.
 *  How      |  Pure functions, no DOM beyond the DataTransfer types.
 *           |  `RULES` holds each kind of pick (sources, attachments,
 *           |  imports, backups, avatars) so the limits are said
 *           |  before anything is sent. `readDrop` walks dropped
 *           |  folders with a cap on depth and count.
 *  Note     |  Nothing here sends a byte. The caller owns upload and
 *           |  its progress. Private notebooks: the picker says the
 *           |  files stay on this computer (`privateLine`); this
 *           |  module never decides where a file goes.
 * ------------------------------------------------------------------
 */

export type PickKind = 'sources' | 'attachments' | 'import' | 'backup' | 'avatar';

export interface PickRules {
  /** Extensions (".pdf") and mime prefixes ("image/"). Empty: anything. */
  accept: readonly string[];
  /** Says what is taken, for the limits line. */
  acceptLabel: string;
  maxBytes: number;
  /** Most files in one pick; more are refused as `count`. */
  maxFiles: number;
  multiple: boolean;
  folders: boolean;
  links: boolean;
  /** What the zone and the limits line call these, singular and plural. */
  noun: { one: string; many: string };
  /** The end of "Add 3 files as sources". */
  as: string;
  verb: string;
}

const MB = 1024 * 1024;

export const SOURCE_EXTENSIONS = [
  '.pdf',
  '.docx',
  '.doc',
  '.pptx',
  '.xlsx',
  '.csv',
  '.md',
  '.markdown',
  '.txt',
  '.html',
  '.htm',
  '.json',
  '.rtf',
  '.epub',
  '.py',
  '.ts',
  '.tsx',
  '.js',
  '.go',
  '.rs',
  '.java',
  '.c',
  '.cpp',
  '.rb',
  '.sql',
  '.yaml',
  '.yml',
  '.toml',
] as const;

export const RULES: Record<PickKind, PickRules> = {
  sources: {
    accept: SOURCE_EXTENSIONS,
    acceptLabel: 'PDF, Word, PowerPoint, Excel, web pages, markdown, text and code',
    maxBytes: 200 * MB,
    maxFiles: 500,
    multiple: true,
    folders: true,
    links: true,
    noun: { one: 'file', many: 'files' },
    as: 'as sources',
    verb: 'Add',
  },
  attachments: {
    accept: [
      '.pdf',
      '.txt',
      '.md',
      '.csv',
      '.json',
      '.py',
      '.ts',
      '.tsx',
      '.js',
      '.go',
      '.rs',
      '.sql',
      'image/',
    ],
    acceptLabel: 'PDF, text, code, CSV and images',
    maxBytes: 25 * MB,
    maxFiles: 10,
    multiple: true,
    folders: false,
    links: false,
    noun: { one: 'file', many: 'files' },
    as: 'to this message',
    verb: 'Attach',
  },
  import: {
    accept: ['.zip', '.json'],
    acceptLabel: 'a .zip or .json export',
    maxBytes: 1024 * MB,
    maxFiles: 1,
    multiple: false,
    folders: false,
    links: false,
    noun: { one: 'export', many: 'exports' },
    as: 'to import',
    verb: 'Import',
  },
  backup: {
    accept: ['.zip', '.tar', '.gz', '.tgz', '.ancile-backup'],
    acceptLabel: 'a backup file',
    maxBytes: 8192 * MB,
    maxFiles: 1,
    multiple: false,
    folders: false,
    links: false,
    noun: { one: 'backup', many: 'backups' },
    as: 'to restore',
    verb: 'Restore',
  },
  avatar: {
    accept: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'],
    acceptLabel: 'a PNG, JPEG, WebP or GIF picture',
    maxBytes: 5 * MB,
    maxFiles: 1,
    multiple: false,
    folders: false,
    links: false,
    noun: { one: 'picture', many: 'pictures' },
    as: 'as your picture',
    verb: 'Use',
  },
};

/** Most files read out of dropped folders, and how deep they are walked. */
export const FOLDER_FILE_CAP = 2000;
export const FOLDER_DEPTH_CAP = 12;
/** Folders that are never worth sending. */
const SKIP_FOLDERS = new Set(['.git', 'node_modules', '.DS_Store', '__pycache__', '.venv']);

export type RefusalReason = 'type' | 'size' | 'empty' | 'count' | 'repeat' | 'unreadable';

export interface Refusal {
  name: string;
  reason: RefusalReason;
  /** One sentence: what happened and what to do. */
  words: string;
}

export interface Judged {
  accepted: File[];
  refused: Refusal[];
}

export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < MB) return `${Math.round(bytes / 1024)} KB`;
  if (bytes < 1024 * MB) return `${Math.round((bytes / MB) * 10) / 10} MB`.replace('.0 ', ' ');
  return `${Math.round((bytes / (1024 * MB)) * 10) / 10} GB`.replace('.0 ', ' ');
}

export const extensionOf = (name: string): string => {
  const base = name.split(/[\\/]/).pop() ?? name;
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i).toLowerCase() : '';
};

export function typeAllowed(f: Pick<File, 'name' | 'type'>, rules: PickRules): boolean {
  if (rules.accept.length === 0) return true;
  const ext = extensionOf(f.name);
  const mime = (f.type || '').toLowerCase();
  return rules.accept.some((a) =>
    a.startsWith('.') ? a === ext : a.endsWith('/') ? mime.startsWith(a) : a === mime,
  );
}

/** The attribute for a native input: extensions and mime types, as the browser wants them. */
export const acceptAttr = (rules: PickRules): string | undefined =>
  rules.accept.length ? rules.accept.map((a) => (a.endsWith('/') ? `${a}*` : a)).join(',') : undefined;

const key = (f: File) => `${f.webkitRelativePath || f.name}|${f.size}|${f.lastModified}`;

/**
 * Judge each file on its own. `have` names files already added (so a repeat is said, not
 * silently doubled); the rest of the pick still goes through.
 */
export function judge(files: readonly File[], rules: PickRules, have: readonly string[] = []): Judged {
  const accepted: File[] = [];
  const refused: Refusal[] = [];
  const seen = new Set<string>();
  const known = new Set(have.map((h) => h.toLowerCase()));
  for (const f of files) {
    const name = f.webkitRelativePath || f.name || 'A file with no name';
    const say = (reason: RefusalReason, words: string) => refused.push({ name, reason, words });
    if (!typeAllowed(f, rules)) {
      say('type', `${name} is not a type this takes. It takes ${rules.acceptLabel}.`);
      continue;
    }
    if (f.size === 0) {
      say('empty', `${name} is empty. Check it opens on this computer, then choose it again.`);
      continue;
    }
    if (f.size > rules.maxBytes) {
      say(
        'size',
        `${name} is ${sizeLabel(f.size)}, over the ${sizeLabel(rules.maxBytes)} limit. Split it, or choose the part you need.`,
      );
      continue;
    }
    const k = key(f);
    if (seen.has(k) || known.has(name.toLowerCase())) {
      say('repeat', `${name} is already here, so it was left out.`);
      continue;
    }
    if (accepted.length >= rules.maxFiles) {
      say(
        'count',
        `${name} was left out: ${rules.maxFiles} ${rules.maxFiles === 1 ? rules.noun.one : rules.noun.many} at a time. Add the rest next.`,
      );
      continue;
    }
    seen.add(k);
    accepted.push(f);
  }
  return { accepted, refused };
}

/** "Add 3 files as sources", "Add 2 files and 1 link as sources", "Attach photo.png to this message". */
export function dropWords(rules: PickRules, n: { files: number; folders?: number; links?: number }): string {
  const parts: string[] = [];
  if (n.folders) parts.push(n.folders === 1 ? '1 folder' : `${n.folders} folders`);
  if (n.files) parts.push(`${n.files} ${n.files === 1 ? rules.noun.one : rules.noun.many}`);
  if (n.links) parts.push(n.links === 1 ? '1 link' : `${n.links} links`);
  if (!parts.length) return `${rules.verb} ${rules.noun.many} ${rules.as}`;
  return `${rules.verb} ${parts.join(' and ')} ${rules.as}`;
}

/** The limits line, said before anything is sent. */
export function limitsLine(rules: PickRules): string {
  const per = rules.maxFiles === 1 ? '' : ' each';
  return `${rules.acceptLabel[0]?.toUpperCase()}${rules.acceptLabel.slice(1)}. Up to ${sizeLabel(rules.maxBytes)}${per}${rules.maxFiles > 1 ? `, ${rules.maxFiles} at a time` : ''}.`;
}

/** Said in the zone for a private notebook: the files go nowhere else. */
export const privateLine = 'This notebook is private. Files stay on this computer.';

const URL_RE = /https?:\/\/[^\s<>"']+/gi;

/** http(s) links in text, one per line or loose, without trailing punctuation, no repeats. */
export function linksIn(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(URL_RE)) {
    const u = m[0].replace(/[).,;:!?]+$/, '');
    try {
      const p = new URL(u);
      if (!/\.[a-z]/i.test(p.hostname) && p.hostname !== 'localhost') continue;
      if (!out.includes(u)) out.push(u);
    } catch {
      // not a link
    }
  }
  return out;
}

export interface Intake {
  files: File[];
  links: string[];
  /** Folders seen in a drop. */
  folders: number;
  /** Things that could not be read (a folder that would not open). */
  unreadable: string[];
  /** The walk stopped at the cap. */
  capped: boolean;
}

export const emptyIntake = (): Intake => ({
  files: [],
  links: [],
  folders: 0,
  unreadable: [],
  capped: false,
});

interface Entry {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  file?: (ok: (f: File) => void, no: (e: unknown) => void) => void;
  createReader?: () => { readEntries: (ok: (e: Entry[]) => void, no: (e: unknown) => void) => void };
}

async function walk(entry: Entry, path: string, depth: number, out: Intake): Promise<void> {
  if (out.files.length >= FOLDER_FILE_CAP) {
    out.capped = true;
    return;
  }
  if (entry.isFile && entry.file) {
    const f = await new Promise<File | null>((ok) => entry.file?.(ok, () => ok(null)));
    if (!f) out.unreadable.push(`${path}${entry.name}`);
    else {
      // Keep the folder path on the name so two README files stay apart.
      if (path)
        Object.defineProperty(f, 'webkitRelativePath', { value: `${path}${entry.name}`, configurable: true });
      out.files.push(f);
    }
    return;
  }
  if (!entry.isDirectory || !entry.createReader) return;
  if (SKIP_FOLDERS.has(entry.name)) return;
  if (depth >= FOLDER_DEPTH_CAP) {
    out.capped = true;
    return;
  }
  const reader = entry.createReader();
  // readEntries returns batches; keep asking until it returns none.
  for (;;) {
    const batch = await new Promise<Entry[] | null>((ok) => reader.readEntries(ok, () => ok(null)));
    if (batch === null) {
      out.unreadable.push(`${path}${entry.name}`);
      return;
    }
    if (!batch.length) return;
    for (const child of batch) await walk(child, `${path}${entry.name}/`, depth + 1, out);
    if (out.capped) return;
  }
}

/**
 * Everything in a drop: files, files inside dropped folders (when `folders` is on; otherwise a
 * folder is counted and skipped), and links from a dragged address. Must be called inside the
 * drop event, before its first await.
 */
export async function readDrop(
  dt: DataTransfer,
  opts: { folders: boolean; links: boolean },
): Promise<Intake> {
  const out = emptyIntake();
  const items = Array.from(dt.items ?? []);
  const entries: (Entry | null)[] = items
    .filter((i) => i.kind === 'file')
    .map(
      (i) => (i as DataTransferItem & { webkitGetAsEntry?: () => Entry | null }).webkitGetAsEntry?.() ?? null,
    );
  const plain = Array.from(dt.files ?? []);
  const haveEntries = entries.some(Boolean);
  if (haveEntries) {
    for (const e of entries) {
      if (!e) continue;
      if (e.isDirectory) {
        out.folders++;
        if (opts.folders) await walk(e, '', 0, out);
      } else await walk(e, '', 0, out);
    }
  } else {
    out.files.push(...plain);
  }
  if (opts.links) {
    const uri = dt.getData?.('text/uri-list') ?? '';
    const txt = dt.getData?.('text/plain') ?? '';
    out.links = linksIn(`${uri}\n${out.files.length ? '' : txt}`);
  }
  return out;
}

/** Files and links on the clipboard. Text that is only links counts as links; other text is left alone. */
export function readPaste(cd: DataTransfer | null, opts: { links: boolean }): Intake {
  const out = emptyIntake();
  if (!cd) return out;
  out.files.push(...Array.from(cd.files ?? []));
  if (opts.links && !out.files.length) {
    const txt = (cd.getData('text/plain') ?? '').trim();
    const rest = txt.replace(URL_RE, '').replace(/[\s,;]+/g, '');
    if (txt && rest === '') out.links = linksIn(txt);
  }
  return out;
}

/** How many things a drag carries, before it is dropped (only the count and kind are readable then). */
export function dragCount(dt: DataTransfer | null): { files: number; hasFiles: boolean; hasLink: boolean } {
  if (!dt) return { files: 0, hasFiles: false, hasLink: false };
  const types = Array.from(dt.types ?? []);
  const files = Array.from(dt.items ?? []).filter((i) => i.kind === 'file').length;
  return {
    files,
    hasFiles: types.includes('Files'),
    hasLink: types.includes('text/uri-list'),
  };
}

export interface Settled {
  files: File[];
  links: string[];
  refused: Refusal[];
}

/**
 * Turn what was given into what is taken and what is said. Files are judged one by one; folders,
 * links and unreadable things the kind of pick cannot take are named, never dropped silently.
 */
export function settle(intake: Intake, rules: PickRules, have: readonly string[] = []): Settled {
  const { accepted, refused } = judge(intake.files, rules, have);
  if (intake.folders && !rules.folders)
    refused.push({
      name: intake.folders === 1 ? 'A folder' : `${intake.folders} folders`,
      reason: 'type',
      words: `${intake.folders === 1 ? 'A folder' : `${intake.folders} folders`} cannot go here. Choose the files inside it.`,
    });
  const links = rules.links ? intake.links : [];
  if (!rules.links && intake.links.length)
    refused.push({
      name: intake.links.length === 1 ? 'A link' : `${intake.links.length} links`,
      reason: 'type',
      words: 'Links cannot be added here. Download the page and choose the file.',
    });
  for (const u of intake.unreadable)
    refused.push({
      name: u,
      reason: 'unreadable',
      words: `${u} could not be read. Check it opens on this computer, then add it again.`,
    });
  if (intake.capped)
    refused.push({
      name: 'A large folder',
      reason: 'count',
      words: `Only the first ${FOLDER_FILE_CAP} files of a folder are read. Add the rest as a second folder.`,
    });
  return { files: accepted, links, refused };
}
