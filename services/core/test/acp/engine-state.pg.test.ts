/**
 * GH1d and GH1f on a real database (needs CORE_TEST_DATABASE_URL; migrations 0079 and 0082 are applied by the global
 * setup): the stored
 * key choice is kept in core.engine_state as a credential id, beside the terms choice and apart from it, and the
 * registry over it hands an engine the key the person chose, read at start. A made-up key.
 */
import postgres, { type Sql } from 'postgres';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { EngineKeySource } from '../../src/acp/engine-key';
import { EngineRegistry } from '../../src/acp/registry';
import { PgEngineState } from '../../src/acp/routes';

const url = inject('pgUrl');
const owner = inject('pgOwner');
const GOOGLE = 'AIza-made-up-google-key-for-the-test';
const OPENROUTER = 'sk-or-made-up-for-the-test';
const ANTHROPIC = 'sk-ant-made-up-for-the-test';
const NAMES: Record<string, string> = { google: 'Google', openrouter: 'OpenRouter', anthropic: 'Anthropic' };
const VALUES: Record<string, string> = { google: GOOGLE, openrouter: OPENROUTER, anthropic: ANTHROPIC };
const keys: EngineKeySource = {
  saved: async () => Object.keys(VALUES).map((id) => ({ id: id as 'google', name: NAMES[id] as string })),
  nameOf: (id) => NAMES[id] ?? id,
  value: async (id) => VALUES[id],
};

describe.skipIf(!url || !owner)('the engine state (postgres)', () => {
  let sql: Sql;
  let state: PgEngineState;
  beforeAll(async () => {
    sql = postgres(url as string, { max: 2, onnotice: () => {} });
    state = new PgEngineState(sql, (owner as { workspaceId: string }).workspaceId);
    await sql`delete from core.engine_state where engine_id in ('gemini', 'codex', 'goose', 'opencode')`;
  });
  afterAll(async () => {
    await sql`delete from core.engine_state where engine_id in ('gemini', 'codex', 'goose', 'opencode')`;
    await sql.end({ timeout: 5 });
  });

  it('keeps the chosen key as an id, beside the terms choice, and turns it off with null', async () => {
    expect(await state.get('gemini')).toBeNull();
    await state.setKey('gemini', 'google');
    expect(await state.get('gemini')).toMatchObject({ stored_key: 'google', terms_accepted_at: null });
    await state.acceptTerms('gemini', 'the maker’s words');
    expect(await state.get('gemini')).toMatchObject({
      stored_key: 'google',
      terms_words: 'the maker’s words',
    });
    await state.setKey('gemini', null);
    expect(await state.get('gemini')).toMatchObject({ stored_key: null, terms_words: 'the maker’s words' });
  });

  it('holds nothing that is a value: the column is the credential id only', async () => {
    await state.setKey('codex', 'openai');
    const rows = await sql<
      { stored_key: string }[]
    >`select stored_key from core.engine_state where engine_id = 'codex'`;
    expect(rows[0]?.stored_key).toBe('openai');
    const all = JSON.stringify(
      await sql`select * from core.engine_state where engine_id in ('gemini', 'codex')`,
    );
    expect(all).not.toContain(GOOGLE);
  });

  it('a registry over it hands Gemini CLI the chosen key, after a restart too', async () => {
    const make = () =>
      new EngineRegistry({
        state: new PgEngineState(sql, (owner as { workspaceId: string }).workspaceId),
        dir: '/d',
        env: { PATH: '' },
        keys,
      });
    expect(await make().keyEnv('gemini')).toEqual({});
    await make().setStoredKey('gemini', 'google');
    // A new registry (a restart of Core) reads the choice from the database.
    expect(await make().keyEnv('gemini')).toEqual({ GEMINI_API_KEY: GOOGLE });
  });

  // GH1f: engines that use several providers keep a list, in the order chosen, beside the one-key choice.
  it('keeps the chosen keys as a list of ids, in order, and turns them off with an empty list', async () => {
    expect((await state.get('goose'))?.stored_keys ?? []).toEqual([]);
    await state.setKeys('goose', ['openrouter', 'anthropic']);
    expect(await state.get('goose')).toMatchObject({
      stored_keys: ['openrouter', 'anthropic'],
      stored_key: null,
    });
    await state.acceptTerms('goose', 'the maker’s words');
    await state.setKey('goose', 'google');
    expect(await state.get('goose')).toMatchObject({
      stored_keys: ['openrouter', 'anthropic'],
      stored_key: 'google',
      terms_words: 'the maker’s words',
    });
    await state.setKeys('goose', ['anthropic']);
    expect((await state.get('goose'))?.stored_keys).toEqual(['anthropic']);
    await state.setKeys('goose', []);
    expect((await state.get('goose'))?.stored_keys).toEqual([]);
    const all = JSON.stringify(await sql`select * from core.engine_state where engine_id = 'goose'`);
    expect(all).not.toContain(OPENROUTER);
    expect(all).not.toContain(ANTHROPIC);
  });

  it('a registry over it hands goose the keys chosen, and OpenCode its own, after a restart too', async () => {
    const make = () =>
      new EngineRegistry({
        state: new PgEngineState(sql, (owner as { workspaceId: string }).workspaceId),
        dir: '/d',
        env: { PATH: '' },
        keys,
      });
    expect(await make().keyEnv('goose')).toEqual({});
    await make().setStoredKeys('goose', ['openrouter', 'anthropic']);
    await make().setStoredKeys('opencode', ['google']);
    // A new registry (a restart of Core) reads the choices from the database.
    expect(await make().keyEnv('goose')).toEqual({
      OPENROUTER_API_KEY: OPENROUTER,
      ANTHROPIC_API_KEY: ANTHROPIC,
      GOOSE_PROVIDER: 'openrouter',
    });
    expect(await make().keyEnv('opencode')).toEqual({ GOOGLE_GENERATIVE_AI_API_KEY: GOOGLE });
    const card = (await make().cards(true)).find((c) => c.id === 'goose');
    expect(card?.stored_keys?.chosen.map((c) => c.id)).toEqual(['openrouter', 'anthropic']);
  });
});
