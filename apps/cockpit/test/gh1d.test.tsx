/**
 * GH1d: "Use my stored key for this tool" on the engine card. Off by default and quiet: the card says nothing about it
 * until a key is chosen, and the choice sits in Details. Once a key is chosen one line names which. Where a maker allows
 * a key and not its own login (Gemini CLI) the choice sits under the warning. The card carries a key's name and never a
 * value: the fixture has none, and the view has nowhere to show one.
 */
import type { EngineCard } from '@nvx/contracts';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EngineCardView, storedKeyWords } from '../src/engines/EngineCards';

afterEach(cleanup);

const base = {
  id: 'gemini',
  name: 'Gemini CLI',
  maker: 'Google',
  transport: 'acp',
  version_pin: '0.67.0',
  installed: true,
  installed_version: '0.67.0',
  requires_node: null,
  install: {
    method: 'npm',
    package: '@google/gemini-cli',
    command: ['gemini', '--acp'],
    docs_url: 'https://www.geminicli.com/docs/',
    integrity_checked: true,
  },
  sign_in: 'unknown',
  terms: {
    verdict: 'conditions',
    words: null,
    source_url: null,
    accepted: false,
    condition: 'With a Gemini API key or Vertex AI. A Google login is against Google’s terms.',
  },
  capabilities: {
    permissions: 'ancile_gate_and_engine',
    files_via_ancile: true,
    terminal_via_ancile: true,
    images: false,
    resumes_sessions: false,
    reports_usage: false,
    data_leaves_machine: true,
  },
  state: 'ready',
  reason: null,
  model_id: 'acp/gemini',
} as const satisfies EngineCard;

const GOOGLE = { id: 'google', name: 'Google' } as const;
type Key = NonNullable<EngineCard['stored_key']>;
const off: Key = { env: 'GEMINI_API_KEY', chosen: null, missing: false, choices: [GOOGLE] };
const noop = () => undefined;
const actions = (extra: Record<string, unknown> = {}) => ({
  onInstall: noop,
  onSignIn: noop,
  onCheck: noop,
  onAccept: noop,
  ...extra,
});

describe('off by default', () => {
  it('says nothing about a stored key on the card while none is chosen', () => {
    const { container } = render(<EngineCardView card={{ ...base, stored_key: off }} actions={actions()} />);
    // No line on the card; the only mention is the closed Details' own row.
    expect(container.querySelector('.eng-card__cond[data-text="meta"]')).toBeNull();
    expect(screen.queryByText(/Using your stored/)).toBeNull();
    expect(container.querySelector('details:not([open]) .eng-card__key')).not.toBeNull();
  });

  it('says nothing, and has no choice, for an engine that takes no key from NVX Ancile', () => {
    render(<EngineCardView card={base} actions={actions()} openDetails />);
    expect(screen.queryByRole('combobox')).toBeNull();
    expect(storedKeyWords(base)).toBeNull();
  });

  it('puts the choice in Details, Off first, then the saved keys that fit by name', () => {
    render(<EngineCardView card={{ ...base, stored_key: off }} actions={actions()} openDetails />);
    const select = screen.getByRole('combobox', { name: 'Use my stored key for Gemini CLI' });
    expect((select as HTMLSelectElement).value).toBe('');
    expect([...(select as HTMLSelectElement).options].map((o) => o.textContent)).toEqual(['Off', 'Google']);
    // The note says what it does, and under which name, and that it is off unless chosen.
    expect(
      screen.getByText(
        /Hands Gemini CLI that one key, as GEMINI_API_KEY, and nothing else\. Off unless you choose one\./,
      ),
    ).toBeTruthy();
  });
});

describe('choosing', () => {
  it('sends the key’s id, or null for Off, and nothing else', () => {
    const choose = vi.fn();
    const { rerender } = render(
      <EngineCardView
        card={{ ...base, stored_key: off }}
        actions={actions({ onChooseKey: choose })}
        openDetails
      />,
    );
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'google' } });
    expect(choose).toHaveBeenLastCalledWith('google');
    rerender(
      <EngineCardView
        card={{ ...base, stored_key: { ...off, chosen: GOOGLE } }}
        actions={actions({ onChooseKey: choose })}
        openDetails
      />,
    );
    fireEvent.change(screen.getByRole('combobox'), { target: { value: '' } });
    expect(choose).toHaveBeenLastCalledWith(null);
  });

  it('names the key in use on the card in one line, and only the name', () => {
    render(<EngineCardView card={{ ...base, stored_key: { ...off, chosen: GOOGLE } }} actions={actions()} />);
    expect(screen.getByText('Using your stored Google key.')).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/AIza|sk-|[A-Za-z0-9]{24,}/);
  });

  it('says plainly when the chosen key is no longer saved, and that the engine gets none', () => {
    const card: EngineCard = {
      ...base,
      stored_key: { env: 'GEMINI_API_KEY', chosen: GOOGLE, missing: true, choices: [] },
    };
    render(<EngineCardView card={card} actions={actions()} openDetails />);
    expect(
      screen.getByText('Your stored Google key is no longer saved, so Gemini CLI gets no key.'),
    ).toBeTruthy();
    const select = screen.getByRole('combobox') as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(['Off', 'Google (no longer saved)']);
  });

  it('says where to add a key when none that fits is saved, and offers nothing to choose', () => {
    const card: EngineCard = {
      ...base,
      stored_key: { env: 'GEMINI_API_KEY', chosen: null, missing: false, choices: [] },
    };
    render(<EngineCardView card={card} actions={actions({ onChooseKey: noop })} openDetails />);
    expect(
      screen.getByText(
        /No key that Gemini CLI can use is saved yet\. Add one in Settings, Models, Accounts and keys/,
      ),
    ).toBeTruthy();
    expect((screen.getByRole('combobox') as HTMLSelectElement).disabled).toBe(true);
  });
});

describe('Gemini CLI against its maker’s terms', () => {
  const against: EngineCard = {
    ...base,
    state: 'against_terms',
    reason:
      'Without a key set up that Google allows, Gemini CLI is off. Choose a stored key on this card to use it with a key.',
    terms: { ...base.terms, verdict: 'against', words: 'A Google login is against Google’s terms.' },
    stored_key: off,
  };

  it('puts the choice under the warning, where it is the way out, without opening Details', () => {
    const choose = vi.fn();
    render(<EngineCardView card={against} actions={actions({ onChooseKey: choose })} />);
    fireEvent.change(screen.getByRole('combobox', { name: 'Use my stored key for Gemini CLI' }), {
      target: { value: 'google' },
    });
    expect(choose).toHaveBeenCalledWith('google');
  });
});

describe('the words', () => {
  it('has the line only while a key is chosen', () => {
    expect(storedKeyWords({ ...base, stored_key: off })?.line).toBeNull();
    expect(storedKeyWords({ ...base, stored_key: { ...off, chosen: GOOGLE } })?.line).toBe(
      'Using your stored Google key.',
    );
  });

  it('uses British spelling, sentence case and no em dash', () => {
    const all = [
      storedKeyWords({ ...base, stored_key: off }),
      storedKeyWords({ ...base, stored_key: { ...off, chosen: GOOGLE } }),
      storedKeyWords({ ...base, stored_key: { env: 'X', chosen: GOOGLE, missing: true, choices: [] } }),
    ]
      .map((w) => `${w?.line ?? ''} ${w?.note ?? ''}`)
      .join(' ');
    expect(all).not.toMatch(/\u2014|–/);
  });
});
