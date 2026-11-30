/**
 * GH1f: "Use my stored keys for this tool" on the card of an engine that uses several providers (goose, OpenCode). Off
 * by default and quiet: the card says nothing until a key is ticked, the ticks sit in Details, and once a key is ticked
 * one line names which. goose's provider is said in one line. The card carries key names and variable names, never a
 * value: the fixture has none, and the view has nowhere to show one.
 */
import type { CredentialId, EngineCard } from '@nvx/contracts';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EngineCardView } from '../src/engines/EngineCards';
import { storedKeysWords } from '../src/engines/StoredKeys';

afterEach(cleanup);

const base = {
  id: 'goose',
  name: 'goose',
  maker: 'Block',
  transport: 'acp',
  version_pin: '1.57.0',
  installed: true,
  installed_version: '1.57.0',
  requires_node: null,
  install: {
    method: 'binary',
    package: null,
    command: ['goose', 'acp'],
    docs_url: 'https://github.com/block/goose/releases',
    integrity_checked: false,
  },
  sign_in: 'unknown',
  terms: { verdict: 'allowed', words: 'Apache License, Version 2.0', source_url: null, accepted: false },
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
  model_id: 'acp/goose',
} as const satisfies EngineCard;

type Keys = NonNullable<EngineCard['stored_keys']>;
const OR = { id: 'openrouter', name: 'OpenRouter', env: 'OPENROUTER_API_KEY' } as const;
const AN = { id: 'anthropic', name: 'Anthropic', env: 'ANTHROPIC_API_KEY' } as const;
const GO = { id: 'google', name: 'Google', env: 'GOOGLE_API_KEY' } as const;
const none: Keys = { choices: [OR, AN, GO], chosen: [], provider: null };
const two: Keys = {
  choices: [OR, AN, GO],
  chosen: [
    { ...OR, missing: false },
    { ...AN, missing: false },
  ],
  provider: { env: 'GOOSE_PROVIDER', value: 'openrouter', from: 'openrouter' },
};
const noop = () => undefined;
const actions = (extra: Record<string, unknown> = {}) => ({
  onInstall: noop,
  onSignIn: noop,
  onCheck: noop,
  onAccept: noop,
  ...extra,
});

describe('off by default', () => {
  it('says nothing on the card while no key is ticked; the only mention is the closed Details', () => {
    const { container } = render(
      <EngineCardView card={{ ...base, stored_keys: none }} actions={actions()} />,
    );
    expect(screen.queryByText(/Using your stored/)).toBeNull();
    expect(container.querySelector('.eng-card__cond[data-text="meta"]')).toBeNull();
    expect(container.querySelector('details:not([open]) .eng-card__keys')).not.toBeNull();
  });

  it('has no ticks for an engine that takes no key this way, and storedKeysWords says nothing', () => {
    render(<EngineCardView card={base} actions={actions()} openDetails />);
    expect(screen.queryByRole('group', { name: /stored keys/ })).toBeNull();
    expect(storedKeysWords(base)).toBeNull();
  });

  it('puts one tick a saved key in Details, none ticked, each with its variable name beside it', () => {
    render(<EngineCardView card={{ ...base, stored_keys: none }} actions={actions()} openDetails />);
    const group = screen.getByRole('group', { name: 'Use my stored keys for goose' });
    const boxes = within(group).getAllByRole('checkbox');
    expect(boxes.map((b) => b.getAttribute('aria-checked'))).toEqual(['false', 'false', 'false']);
    expect(boxes.map((b) => b.textContent)).toEqual([
      'OpenRouterOPENROUTER_API_KEY',
      'AnthropicANTHROPIC_API_KEY',
      'GoogleGOOGLE_API_KEY',
    ]);
    expect(
      screen.getByText(
        'Hands goose each key you tick, under its provider’s usual variable name, and nothing else. Off unless you tick one.',
      ),
    ).toBeTruthy();
    // No provider line until a key is ticked.
    expect(screen.queryByText(/as its provider/)).toBeNull();
  });
});

describe('ticking', () => {
  it('sends the key ids in the order ticked, and an empty list for none', () => {
    const choose = vi.fn();
    const { rerender } = render(
      <EngineCardView
        card={{ ...base, stored_keys: none }}
        actions={actions({ onChooseKeys: choose })}
        openDetails
      />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: /OpenRouter/ }));
    expect(choose).toHaveBeenLastCalledWith(['openrouter']);
    rerender(
      <EngineCardView
        card={{
          ...base,
          stored_keys: { ...none, chosen: [{ ...OR, missing: false }], provider: two.provider },
        }}
        actions={actions({ onChooseKeys: choose })}
        openDetails
      />,
    );
    fireEvent.click(screen.getByRole('checkbox', { name: /Google/ }));
    expect(choose).toHaveBeenLastCalledWith(['openrouter', 'google']);
    fireEvent.click(screen.getByRole('checkbox', { name: /OpenRouter/ }));
    expect(choose).toHaveBeenLastCalledWith([]);
  });

  it('names the keys in use on the card in one line, and goose’s provider in Details, and only names', () => {
    const { container } = render(
      <EngineCardView card={{ ...base, stored_keys: two }} actions={actions()} openDetails />,
    );
    expect(screen.getByText('Using your stored OpenRouter and Anthropic keys.')).toBeTruthy();
    expect(
      screen.getByText(
        'goose starts with OpenRouter as its provider (GOOSE_PROVIDER), from the first key you ticked.',
      ),
    ).toBeTruthy();
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes.map((b) => b.getAttribute('aria-checked'))).toEqual(['true', 'true', 'false']);
    // Nothing on the card is shaped like a key: no prefix, and no value-length run inside a name.
    expect(container.textContent).not.toMatch(/AIza|sk-|sk_/);
    for (const el of container.querySelectorAll('li, .eng-card__cond, .mute'))
      expect(el.textContent).not.toMatch(/[A-Za-z0-9]{24,}/);
  });

  it('says one key in the singular', () => {
    render(
      <EngineCardView
        card={{ ...base, stored_keys: { ...two, chosen: [{ ...OR, missing: false }] } }}
        actions={actions()}
      />,
    );
    expect(screen.getByText('Using your stored OpenRouter key.')).toBeTruthy();
  });

  it('shows no provider line for an engine that finds the keys itself (OpenCode)', () => {
    render(
      <EngineCardView
        card={{ ...base, id: 'opencode', name: 'OpenCode', stored_keys: { ...two, provider: null } }}
        actions={actions()}
        openDetails
      />,
    );
    expect(screen.queryByText(/as its provider/)).toBeNull();
    expect(screen.getByText('Using your stored OpenRouter and Anthropic keys.')).toBeTruthy();
  });

  it('cannot be changed from a card that has no way to send the choice', () => {
    render(<EngineCardView card={{ ...base, stored_keys: none }} actions={actions()} openDetails />);
    for (const b of screen.getAllByRole('checkbox')) expect((b as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('a ticked key that is no longer saved', () => {
  const gone: Keys = {
    choices: [AN, GO],
    chosen: [
      { ...OR, missing: true },
      { ...AN, missing: false },
    ],
    provider: { env: 'GOOSE_PROVIDER', value: 'anthropic', from: 'anthropic' },
  };

  it('is said plainly beside the keys that are used, and the provider moves to the next key', () => {
    render(<EngineCardView card={{ ...base, stored_keys: gone }} actions={actions()} openDetails />);
    expect(
      screen.getByText(
        'Using your stored Anthropic key. Your stored OpenRouter key is no longer saved, so goose gets no key for it.',
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        'goose starts with Anthropic as its provider (GOOSE_PROVIDER), from the first key you ticked.',
      ),
    ).toBeTruthy();
    const row = screen.getByRole('checkbox', { name: /OpenRouter \(no longer saved\)/ });
    expect(row.getAttribute('aria-checked')).toBe('true');
  });

  it('is dropped when it is unticked, and when another key is ticked beside it', () => {
    const choose = vi.fn();
    render(
      <EngineCardView
        card={{ ...base, stored_keys: gone }}
        actions={actions({ onChooseKeys: choose })}
        openDetails
      />,
    );
    // Core would refuse a list that holds a key that is not saved, so it is never sent back.
    fireEvent.click(screen.getByRole('checkbox', { name: /OpenRouter \(no longer saved\)/ }));
    expect(choose).toHaveBeenLastCalledWith(['anthropic']);
    fireEvent.click(screen.getByRole('checkbox', { name: /Google/ }));
    expect(choose).toHaveBeenLastCalledWith(['anthropic', 'google']);
  });
});

describe('no key that fits is saved', () => {
  it('says where to add one, and offers nothing to tick', () => {
    const card: EngineCard = { ...base, stored_keys: { choices: [], chosen: [], provider: null } };
    render(<EngineCardView card={card} actions={actions({ onChooseKeys: noop })} openDetails />);
    expect(
      screen.getByText(
        'No key that goose can use is saved yet. Add one in Settings, Models, Accounts and keys, then tick it here.',
      ),
    ).toBeTruthy();
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
  });
});

describe('words', () => {
  it('uses British spelling, sentence case and no em dash', () => {
    const { container } = render(
      <EngineCardView card={{ ...base, stored_keys: two }} actions={actions()} openDetails />,
    );
    expect(container.textContent).not.toMatch(/[\u2014–]/);
    // The words this build added (the maker's own words, such as a licence name, are not ours).
    const ours = [...container.querySelectorAll('li, .eng-card__cond, .mute')]
      .map((e) => e.textContent)
      .join(' ');
    expect(ours).toContain('tick');
    expect(ours).not.toMatch(/\b(color|center|license|organization|favorite)\b/i);
  });

  it('keeps the one-key choice of GH1d for an engine with one provider', () => {
    const card: EngineCard = {
      ...base,
      id: 'gemini',
      name: 'Gemini CLI',
      stored_key: {
        env: 'GEMINI_API_KEY',
        chosen: null,
        missing: false,
        choices: [{ id: 'google', name: 'Google' } as { id: CredentialId; name: string }],
      },
    };
    render(<EngineCardView card={card} actions={actions({ onChooseKey: noop })} openDetails />);
    expect(screen.getByRole('combobox', { name: 'Use my stored key for Gemini CLI' })).toBeTruthy();
    expect(screen.queryByRole('group', { name: /stored keys/ })).toBeNull();
  });
});
