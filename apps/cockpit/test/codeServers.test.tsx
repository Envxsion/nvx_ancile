/**
 * CD1a: Settings › Extensions and automations › Code intelligence says where each language server stands in plain
 * words, shows the size before anything is fetched, offers one found on this computer without a download, and gives
 * each state its one action: Turn on (or Try again after a failed fetch), Turn off, nothing while it is fetching.
 */
import type { CodeServerView } from '@nvx/contracts';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CodeServersCard, sizeWords, stateLine } from '../src/codeintel/CodeServers';

const MB = 1024 * 1024;
const server = (o: Partial<CodeServerView> = {}): CodeServerView => ({
  id: 'typescript',
  kind: 'language_server',
  name: 'TypeScript',
  languages: 'TypeScript and JavaScript',
  state: 'off',
  enabled: false,
  found_on_path: false,
  source: 'none',
  version: 'typescript-language-server 5.3.0 with TypeScript 5.9.3',
  size_bytes: 26 * MB,
  fetched_bytes: null,
  running: 0,
  detail: null,
  ...o,
});

describe('what each state says', () => {
  it('gives the size before anything is fetched', () => {
    expect(sizeWords(26 * MB)).toBe('about 26 MB');
    expect(sizeWords(null)).toBeNull();
    expect(stateLine(server())).toBe(
      'Off. Turning it on fetches about 26 MB (typescript-language-server 5.3.0 with TypeScript 5.9.3).',
    );
  });

  it('says a program found on this computer is used as it is', () => {
    expect(stateLine(server({ found_on_path: true }))).toBe(
      'Off. Found on this computer: turning it on uses that one, and downloads nothing.',
    );
  });

  it('says how far a fetch has got', () => {
    expect(stateLine(server({ state: 'installing', fetched_bytes: 11 * MB }))).toBe(
      'Fetching: 11 MB of 26 MB.',
    );
    expect(stateLine(server({ state: 'installing' }))).toBe('Fetching.');
  });

  it('says what starting, ready and crashed mean for an agent', () => {
    expect(stateLine(server({ state: 'starting' }))).toBe(
      'Starting. Answers come from a text search until it is ready.',
    );
    expect(stateLine(server({ state: 'ready', running: 0 }))).toBe('Ready. Starts when an agent needs it.');
    expect(stateLine(server({ state: 'ready', running: 1 }))).toBe('Ready. Running for 1 project folder.');
    expect(stateLine(server({ state: 'ready', running: 2 }))).toBe('Ready. Running for 2 project folders.');
    expect(stateLine(server({ state: 'crashed', detail: 'It stopped twice in a row.' }))).toBe(
      'It stopped twice in a row.',
    );
  });

  it('uses no em dash and no hype in any line', () => {
    const states: CodeServerView['state'][] = ['off', 'installing', 'starting', 'ready', 'crashed'];
    for (const state of states) expect(stateLine(server({ state }))).not.toMatch(/\u2014|!|amazing|powerful/);
    for (const state of states)
      expect(stateLine(astGrep({ state }))).not.toMatch(/\u2014|!|amazing|powerful/);
  });

  it('says what ready means for ast-grep, which has no server to start', () => {
    expect(stateLine(astGrep({ state: 'ready', enabled: true }))).toBe(
      'Ready. Used when an agent searches or rewrites by code structure.',
    );
    // A server that is not running has nothing to say about project folders either.
    expect(stateLine(astGrep({ state: 'ready', enabled: true, running: 0 }))).not.toMatch(
      /Running|Starts when/,
    );
    expect(stateLine(astGrep({ state: 'off', size_bytes: 16 * MB, version: 'ast-grep 0.51.3' }))).toBe(
      'Off. Turning it on fetches about 16 MB (ast-grep 0.51.3).',
    );
    expect(stateLine(astGrep({ state: 'crashed', detail: 'The program is not there any more.' }))).toBe(
      'The program is not there any more.',
    );
  });
});

const astGrep = (o: Partial<CodeServerView> = {}): CodeServerView =>
  server({
    id: 'ast-grep',
    kind: 'structure_search',
    name: 'ast-grep',
    languages: 'Search and rewrite by code structure, in most languages',
    version: 'ast-grep 0.51.3',
    size_bytes: 16 * MB,
    ...o,
  });

describe('the card', () => {
  const four = (over: Partial<CodeServerView> = {}): CodeServerView[] => [
    server(over),
    server({ id: 'python', name: 'Python', languages: 'Python', size_bytes: 19 * MB }),
    server({ id: 'rust', name: 'Rust', languages: 'Rust' }),
    server({ id: 'go', name: 'Go', languages: 'Go', size_bytes: null }),
  ];

  it('offers Turn on for a server that is off, and tells the card which one', () => {
    const onTurnOn = vi.fn();
    render(<CodeServersCard state="ready" servers={four()} onTurnOn={onTurnOn} />);
    const buttons = screen.getAllByRole('button', { name: 'Turn on' });
    expect(buttons).toHaveLength(4);
    fireEvent.click(buttons[1] as HTMLElement);
    expect(onTurnOn).toHaveBeenCalledWith('python');
  });

  it('lists ast-grep as the fifth row, with its own Turn on, and no server wording', () => {
    const onTurnOn = vi.fn();
    render(<CodeServersCard state="ready" servers={[...four(), astGrep()]} onTurnOn={onTurnOn} />);
    const buttons = screen.getAllByRole('button', { name: 'Turn on' });
    expect(buttons).toHaveLength(5);
    fireEvent.click(buttons[4] as HTMLElement);
    expect(onTurnOn).toHaveBeenCalledWith('ast-grep');
    expect(screen.getByText('Search and rewrite by code structure, in most languages')).toBeTruthy();
    expect(screen.getAllByText('Off. Turning it on fetches about 16 MB (ast-grep 0.51.3).')).toHaveLength(1);
  });

  it('offers Turn off for a server that is ready, and nothing while one is being fetched', () => {
    const onTurnOff = vi.fn();
    render(
      <CodeServersCard
        state="ready"
        servers={[
          server({ state: 'ready', enabled: true, running: 1 }),
          server({
            id: 'python',
            name: 'Python',
            state: 'installing',
            fetched_bytes: 5 * MB,
            size_bytes: 19 * MB,
          }),
        ]}
        onTurnOff={onTurnOff}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Turn off' }));
    expect(onTurnOff).toHaveBeenCalledWith('typescript');
    expect(screen.queryByRole('button', { name: 'Turn on' })).toBeNull();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    expect(screen.getByText('Fetching: 5 MB of 19 MB.')).toBeTruthy();
  });

  it('says Try again after a failed fetch, with the reason in words', () => {
    render(
      <CodeServersCard
        state="ready"
        servers={[
          server({
            detail: 'The downloaded files did not match the maker’s published hash, so they were not used.',
          }),
        ]}
      />,
    );
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    expect(screen.getByText(/did not match the maker’s published hash/)).toBeTruthy();
  });

  it('shows a crashed server’s reason and lets you turn it off', () => {
    render(
      <CodeServersCard
        state="ready"
        servers={[
          server({
            id: 'rust',
            name: 'Rust',
            state: 'crashed',
            enabled: true,
            detail: 'It stopped twice in a row.',
          }),
        ]}
      />,
    );
    expect(screen.getByText('It stopped twice in a row.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Turn off' })).toBeTruthy();
  });

  it('says so when Core is away, and offers Try again when the list could not be read', () => {
    const { unmount } = render(<CodeServersCard state="offline" />);
    expect(screen.getByText('Core is not answering')).toBeTruthy();
    unmount();
    const retry = vi.fn();
    render(<CodeServersCard state="error" onRetry={retry} />);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalled();
  });
});
