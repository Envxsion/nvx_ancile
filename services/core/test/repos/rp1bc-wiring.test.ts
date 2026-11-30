/**
 * RP1bc item 4 (wiring): the suggestion goes through the gateway as a utility call, on models on this computer only
 * for a private notebook's repository, and a repository is private when any notebook or thread it is linked to may
 * not use cloud models. The gateway and the registry are fakes that record what they were asked.
 */
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Gateway } from '../../src/gateway/gateway';
import type { ModelRegistry } from '../../src/gateway/registry';
import type { SuggestInput } from '../../src/repos/extras';
import { RepoService } from '../../src/repos/service';
import { MemorySettings } from '../../src/settings';
import { modelSuggester, repoIsPrivate, wireRepoTree } from '../../src/wiring/rp1bc';
import { type Fixture, fixture } from './rp1a-helpers';

const PROMPTS = resolve(import.meta.dirname, '../../../../prompts');

const input = (local: boolean): SuggestInput => ({
  path: 'src/a.ts',
  mine: 'main',
  theirs: 'feature/x',
  local,
  parts: [{ index: 0, mine: ['const a = 1;'], theirs: ['const a = 2;'], base: null, before: [], after: [] }],
});

/** A registry and a gateway that remember what they were asked, and answer with `reply`. */
function fakes(reply: string, chainsLocal: (local: boolean) => boolean = () => true) {
  const asked: { taskClass: string; local: boolean; user: string; system: string | undefined }[] = [];
  let lastLocal = false;
  const registry = {
    chain: (_taskClass: string, _p: unknown, opts: { local?: boolean } = {}) => {
      lastLocal = !!opts.local;
      return chainsLocal(lastLocal) ? [{ id: 'm1' }] : [];
    },
  } as unknown as ModelRegistry;
  const gateway = {
    async *stream(_chain: unknown, req: { system?: string; messages: { content: string }[] }) {
      asked.push({
        taskClass: 'utility',
        local: lastLocal,
        user: req.messages[0]?.content ?? '',
        system: req.system,
      });
      yield { type: 'model', modelId: 'fake-1' };
      yield { type: 'chunk', modelId: 'fake-1', chunk: { type: 'text', delta: reply } };
      yield {
        type: 'chunk',
        modelId: 'fake-1',
        chunk: { type: 'finish', usage: { inputTokens: 1, outputTokens: 1 } },
      };
    },
  } as unknown as Gateway;
  return { registry, gateway, asked };
}

describe('the model suggester', () => {
  it('runs the repos.resolve-conflict prompt through the gateway with the parts in it', async () => {
    const f = fakes('{"parts":[{"part":1,"take":"mine","reason":"ok"}]}');
    const ask = modelSuggester({ gateway: f.gateway, registry: f.registry, promptsDir: PROMPTS });
    const out = await ask(input(false));
    expect(out).toEqual({
      text: '{"parts":[{"part":1,"take":"mine","reason":"ok"}]}',
      model: 'fake-1',
      local: false,
    });
    const call = f.asked[0];
    expect(call?.system).toContain('repos.resolve-conflict');
    expect(call?.local).toBe(false);
    // The prompt file's words and the parts, in the one message; and it says not to write the file.
    expect(call?.user).toContain('src/a.ts');
    expect(call?.user).toContain('### Part 1');
    expect(call?.user).toContain('const a = 2;');
    expect(call?.user).toMatch(/Do not write or rewrite any of the file/);
  });

  it('asks the registry for models on this computer only when the repository is private', async () => {
    const f = fakes('{}');
    const ask = modelSuggester({ gateway: f.gateway, registry: f.registry, promptsDir: PROMPTS });
    await ask(input(true));
    expect(f.asked[0]?.local).toBe(true);
  });

  it('answers null, so nothing is offered, when no model on this computer is set up', async () => {
    const f = fakes('{}', (local) => !local);
    const ask = modelSuggester({ gateway: f.gateway, registry: f.registry, promptsDir: PROMPTS });
    expect(await ask(input(true))).toBeNull();
    // Nothing was sent anywhere.
    expect(f.asked).toEqual([]);
    // The same repository, not private, still has the other models.
    expect(await ask(input(false))).not.toBeNull();
  });
});

describe('what makes a repository private', () => {
  let fx: Fixture;
  let repos: RepoService;
  let id: string;
  beforeEach(async () => {
    fx = await fixture({ deps: {} });
    repos = fx.repos;
    id = await fx.add();
  });
  afterEach(() => fx.cleanup());

  const privacy = (privateNotebooks: string[], privateThreads: string[]) => ({
    allows: async (_cap: string, ctx: { notebookId?: string | null; threadId?: string | null } = {}) =>
      !(
        (ctx.notebookId && privateNotebooks.includes(ctx.notebookId)) ||
        (ctx.threadId && privateThreads.includes(ctx.threadId))
      ),
  });

  it('is not private when linked to nothing, or only to notebooks and threads that may use cloud models', async () => {
    const isPrivate = repoIsPrivate(repos, privacy(['nb_private'], ['thr_private']));
    expect(await isPrivate(id)).toBe(false);
    await repos.link('notebook', 'nb_open', id);
    await repos.link('thread', 'thr_open', id);
    expect(repos.linksOf(id)).toEqual({ notebooks: ['nb_open'], threads: ['thr_open'] });
    expect(await isPrivate(id)).toBe(false);
  });

  it('is private when any notebook it is linked to is private, or any thread that left one', async () => {
    await repos.link('notebook', 'nb_open', id);
    await repos.link('notebook', 'nb_private', id);
    expect(await repoIsPrivate(repos, privacy(['nb_private'], []))(id)).toBe(true);
    await repos.link('notebook', 'nb_private', null);
    expect(await repoIsPrivate(repos, privacy(['nb_private'], []))(id)).toBe(false);
    await repos.link('thread', 'thr_private', id);
    expect(await repoIsPrivate(repos, privacy([], ['thr_private']))(id)).toBe(true);
  });

  it('fills the service’s slots in one call', () => {
    const f = fakes('{}');
    const bare = new RepoService({ settings: new MemorySettings(), pollMs: 0 });
    wireRepoTree({
      repos: bare,
      undo: {} as never,
      gateway: f.gateway,
      registry: f.registry,
      privacy: privacy([], []),
      env: { ANCILE_PROMPTS_DIR: PROMPTS },
    });
    expect(bare.extras.ghosts).not.toBeNull();
    expect(bare.extras.suggest).not.toBeNull();
    expect(bare.extras.isPrivate).not.toBeNull();
  });
});
