/**
 * ------------------------------------------------------------------
 *  Title    |  The language-server catalogue
 *  Ref      |  CD1a · adapted from vendor/opencode lsp/server.ts and
 *           |  lsp/language.ts (MIT, see NOTICE.md)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Which servers NVX Ancile knows (TypeScript and
 *           |  JavaScript, Python, Rust, Go), which files each one
 *           |  covers, what marks a project's root for it, what to look
 *           |  for on this computer's PATH, and the pinned download
 *           |  that "Turn on" fetches.
 *  How      |  Data only. TypeScript and Python come from npm
 *           |  (typescript-language-server with TypeScript, pyright):
 *           |  each package is pinned by npm's own sha512 integrity.
 *           |  Rust is rust-analyzer's release asset, pinned by the
 *           |  sha256 GitHub publishes for it. Go has no published
 *           |  binary: gopls is built from its pinned module version
 *           |  by the Go toolchain on this computer (Go's checksum
 *           |  database checks the source). Pins were read from the
 *           |  registry and the release on 22 Nov 2026; moving one is
 *           |  a change here, with the new hash.
 *  Note     |  Nothing here is fetched or run. install.ts fetches;
 *           |  manager.ts runs. typescript-language-server 5.3.0
 *           |  needs Node 20 or newer (6.x needs 22.22), and
 *           |  TypeScript 5.9 is the last release that has tsserver.js.
 * ------------------------------------------------------------------
 */

import { basename, dirname, join, resolve } from 'node:path';
import type { CodeServerId } from '@nvx/contracts';
import { isInsidePath, isSamePath } from '../files/pathrules';

export type ServerPlatform =
  | 'win32-x64'
  | 'win32-arm64'
  | 'darwin-x64'
  | 'darwin-arm64'
  | 'linux-x64'
  | 'linux-arm64';

export interface NpmPin {
  package: string;
  version: string;
  /** npm's integrity for the tarball (sha512). */
  integrity: string;
  unpackedBytes: number;
}

export interface ReleaseAsset {
  url: string;
  /** The sha256 GitHub publishes for the asset, as hex. */
  sha256: string;
  /** Download size in bytes: shown before fetching, and the most that is ever read. */
  bytes: number;
  /** `gz`: one gzipped program. `zip`: an archive holding it. */
  format: 'gz' | 'zip';
}

export type InstallSpec =
  | { kind: 'npm'; label: string; packages: NpmPin[] }
  | { kind: 'release'; label: string; binary: string; assets: Partial<Record<ServerPlatform, ReleaseAsset>> }
  | { kind: 'go'; label: string; module: string; version: string; binary: string; commit: string };

export interface ServerDef {
  id: CodeServerId;
  /** What messages call it. */
  name: string;
  /** What the card says it understands. */
  languages: string;
  /** Lower-case extension with its dot, to the LSP language id. */
  extensions: Record<string, string>;
  /** File or folder names that mark a root for this server; the nearest one above a file wins. */
  rootMarkers: string[];
  /**
   * Programs looked for on the PATH, in order, and the arguments that make them speak LSP on stdio. `probe` is a
   * quick question (`--version`) a working program answers and a stand-in does not: rustup leaves a `rust-analyzer`
   * on the PATH that only says "Unknown binary" when the component is not installed. A program that exits with an
   * error on it is not offered as found. `probeSays`: what a program that is the real thing prints for it.
   * `exeOnly`: on Windows a `.cmd` or `.bat` launcher is not offered, because a pattern or replacement has to reach
   * the program as one exact argument and the command shell a launcher needs would read its quotes and symbols.
   */
  onPath: { names: string[]; args: string[]; probe?: string[]; probeSays?: RegExp; exeOnly?: boolean };
  install: InstallSpec;
}

const RA_TAG = '2026-11-16';
const ra = (asset: string, sha256: string, bytes: number, format: 'gz' | 'zip'): ReleaseAsset => ({
  url: `https://github.com/rust-lang/rust-analyzer/releases/download/${RA_TAG}/${asset}`,
  sha256,
  bytes,
  format,
});

export const SERVERS: readonly ServerDef[] = [
  {
    id: 'typescript',
    name: 'TypeScript',
    languages: 'TypeScript and JavaScript',
    extensions: {
      '.ts': 'typescript',
      '.tsx': 'typescriptreact',
      '.mts': 'typescript',
      '.cts': 'typescript',
      '.js': 'javascript',
      '.jsx': 'javascriptreact',
      '.mjs': 'javascript',
      '.cjs': 'javascript',
    },
    rootMarkers: ['tsconfig.json', 'jsconfig.json', 'package.json'],
    onPath: { names: ['typescript-language-server'], args: ['--stdio'], probe: ['--version'] },
    install: {
      kind: 'npm',
      label: 'typescript-language-server 5.3.0 with TypeScript 5.9.3',
      packages: [
        {
          package: 'typescript-language-server',
          version: '5.3.0',
          integrity:
            'sha512-5puofxZHgFdAYtfNpmwCAvgtaYgg8wrUnH30m7Ze3QuguId5RNRadKASpOpyDxTyUdAF51FjhTdjntLw/EuWcQ==',
          unpackedBytes: 2_335_451,
        },
        {
          package: 'typescript',
          version: '5.9.3',
          integrity:
            'sha512-jl1vZzPDinLr9eUt3J/t7V6FgNEw9QjvBPdysz9KfQDD41fQrC2Y4vKQdiaUpFT4bXlb1RHhLpp8wtm6M5TgSw==',
          unpackedBytes: 23_625_066,
        },
      ],
    },
  },
  {
    id: 'python',
    name: 'Python',
    languages: 'Python',
    extensions: { '.py': 'python', '.pyi': 'python' },
    rootMarkers: [
      'pyrightconfig.json',
      'pyproject.toml',
      'setup.py',
      'setup.cfg',
      'requirements.txt',
      'Pipfile',
    ],
    onPath: { names: ['pyright-langserver', 'basedpyright-langserver'], args: ['--stdio'] },
    install: {
      kind: 'npm',
      label: 'Pyright 1.1.414',
      packages: [
        {
          package: 'pyright',
          version: '1.1.414',
          integrity:
            'sha512-FPZZb51jepDX4eP7TEYDeNFtmE3WgwkkEcJpvH3/QmUSsj0EAy3LXu+xB4T/FWDejtsXlCfFr/rbWFjwuwuXww==',
          unpackedBytes: 19_457_120,
        },
      ],
    },
  },
  {
    id: 'rust',
    name: 'Rust',
    languages: 'Rust',
    extensions: { '.rs': 'rust' },
    rootMarkers: ['Cargo.toml'],
    onPath: { names: ['rust-analyzer'], args: [], probe: ['--version'] },
    install: {
      kind: 'release',
      label: `rust-analyzer ${RA_TAG}`,
      binary: 'rust-analyzer',
      assets: {
        'win32-x64': ra(
          'rust-analyzer-x86_64-pc-windows-msvc.zip',
          'dbf0c36ec54cf727d34cc40c9994fe71b7d52e3c28a3112c3deca1aba46fbc8f',
          18_054_633,
          'zip',
        ),
        'win32-arm64': ra(
          'rust-analyzer-aarch64-pc-windows-msvc.zip',
          '2e8fd876300eeee87afd6de18c79eb17bab425a9b755043c63d5023d58de37b7',
          16_197_678,
          'zip',
        ),
        'darwin-x64': ra(
          'rust-analyzer-x86_64-apple-darwin.gz',
          '6901d956b4f2b091343eaf3570944098488f3ffec018987145285ed8253c07d2',
          15_080_897,
          'gz',
        ),
        'darwin-arm64': ra(
          'rust-analyzer-aarch64-apple-darwin.gz',
          '608b7c7d6bec1fcd6c964578b1f8234888afe6d6c0e7915284f1e2fd36ef1343',
          14_345_012,
          'gz',
        ),
        'linux-x64': ra(
          'rust-analyzer-x86_64-unknown-linux-gnu.gz',
          '4a08727a03094e5114db4438e4bd1d6182cc26eff37d6962115ea1ec1a491ca3',
          15_663_964,
          'gz',
        ),
        'linux-arm64': ra(
          'rust-analyzer-aarch64-unknown-linux-gnu.gz',
          '73d8b9b87384b3115a183a8a51db9f7c205ce4c89ea511f3c8c8fea863038a50',
          15_120_173,
          'gz',
        ),
      },
    },
  },
  {
    id: 'go',
    name: 'Go',
    languages: 'Go',
    extensions: { '.go': 'go' },
    rootMarkers: ['go.work', 'go.mod'],
    onPath: { names: ['gopls'], args: [], probe: ['version'] },
    install: {
      kind: 'go',
      label: 'gopls v0.24.0',
      module: 'golang.org/x/tools/gopls',
      version: 'v0.24.0',
      binary: 'gopls',
      commit: '1f9922d1dcc5836d5c5bcb552c8fed230f885372',
    },
  },
];

const SG_TAG = '0.51.3';
const sg = (asset: string, sha256: string, bytes: number): ReleaseAsset => ({
  url: `https://github.com/ast-grep/ast-grep/releases/download/${SG_TAG}/${asset}`,
  sha256,
  bytes,
  format: 'zip',
});

/**
 * CD1b: ast-grep (MIT), structure-aware search and rewrite. Not a language server: it has no files of its own to
 * answer for (`extensions` is empty, so no file ever picks it as its server), no project root and no process that
 * stays running; a tool runs it for one question. It is in the catalogue so that it is pinned, hashed, fetched
 * only on Turn on and offered as "Found on this computer" exactly as the servers are. The names looked for on
 * the PATH are `ast-grep` and `sg`; `sg` is also a program that ships with Linux (shadow-utils), so it counts only
 * when it says it is ast-grep. Pins are the 0.51.3 release's own asset names, sizes and sha256 digests, read from
 * GitHub's release record on 22 Nov 2026; each zip holds `ast-grep` and `sg`.
 */
export const AST_GREP: ServerDef = {
  id: 'ast-grep',
  name: 'ast-grep',
  languages: 'Search and rewrite by code structure, in most languages',
  extensions: {},
  rootMarkers: [],
  onPath: {
    names: ['ast-grep', 'sg'],
    args: [],
    probe: ['--version'],
    probeSays: /ast-grep/i,
    exeOnly: true,
  },
  install: {
    kind: 'release',
    label: `ast-grep ${SG_TAG}`,
    binary: 'ast-grep',
    assets: {
      'win32-x64': sg(
        'app-x86_64-pc-windows-msvc.zip',
        '1f27ff60ee033bdfe5d7ea781a869e410b2d882d6c84a6afea8280fc4bbf0716',
        16_612_321,
      ),
      'win32-arm64': sg(
        'app-aarch64-pc-windows-msvc.zip',
        '6a0f389cd8bbf15ff29231fedf728c08e1be414ffc88389d03732415c4110c5e',
        15_880_556,
      ),
      'darwin-x64': sg(
        'app-x86_64-apple-darwin.zip',
        'af04ed50179e51316a0139b8bb39502a3841d6c8e9fd9a4bac40987a8c7c3acd',
        8_867_849,
      ),
      'darwin-arm64': sg(
        'app-aarch64-apple-darwin.zip',
        '7954eab1e2803d1485f263377be7f359db6d3915312b5d773cd575eb009330b1',
        8_795_569,
      ),
      'linux-x64': sg(
        'app-x86_64-unknown-linux-gnu.zip',
        '22803eb0c5bf83164fb7fd76d4721d355ecf0c8466ef47342c1ec7d80897ca47',
        9_159_525,
      ),
      'linux-arm64': sg(
        'app-aarch64-unknown-linux-gnu.zip',
        '5b44fd68e78744934b359b07badce347d4197ed50b341d50f1f99d056ecedb08',
        8_686_914,
      ),
    },
  },
};

/** Everything Turn on can fetch or find: the four language servers, then ast-grep. */
export const PROGRAMS: readonly ServerDef[] = [...SERVERS, AST_GREP];

export function serverById(id: string): ServerDef | undefined {
  return SERVERS.find((s) => s.id === id);
}

const extOf = (file: string): string => {
  const b = basename(file);
  const i = b.lastIndexOf('.');
  return i <= 0 ? '' : b.slice(i).toLowerCase();
};

/** The server whose language this file is, and the LSP language id; undefined for any other file. */
export function serverForFile(file: string): { def: ServerDef; languageId: string } | undefined {
  const ext = extOf(file);
  for (const def of SERVERS) {
    const languageId = def.extensions[ext];
    if (languageId) return { def, languageId };
  }
  return undefined;
}

/**
 * The folder a server is rooted at for a file: the nearest folder at or above the file that holds one of the
 * server's root markers, never above `ceiling` (the allowed part of the project folder the file is in). With no
 * marker below the ceiling the ceiling itself is the root. `exists` is injected so tests need no disk.
 */
export async function rootFor(
  def: ServerDef,
  file: string,
  ceiling: string,
  exists: (path: string) => Promise<boolean>,
): Promise<string> {
  const top = resolve(ceiling);
  let dir = resolve(dirname(file));
  for (;;) {
    for (const marker of def.rootMarkers) if (await exists(join(dir, marker))) return dir;
    if (isSamePath(dir, top)) return top;
    const up = dirname(dir);
    if (up === dir || !isInsidePath(up, top)) return top;
    dir = up;
  }
}

/** The platform key a pin is stored under, or null for one no server is published for. */
export function serverPlatform(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): ServerPlatform | null {
  if (arch !== 'x64' && arch !== 'arm64') return null;
  if (platform !== 'win32' && platform !== 'darwin' && platform !== 'linux') return null;
  return `${platform}-${arch}` as ServerPlatform;
}
