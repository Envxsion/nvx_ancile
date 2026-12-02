/**
 * QF15a.
 *
 * 1. A call whose arguments hold a secret asks in every tier, Auto included, and says so. The lab let
 *    `fs_write` of "GitHub token ...: ghp_livelab-canary-..." through in Auto (no vendor shape matches it).
 * 2. Auto does not ask for routine outward reads: a search, a page read, a notification. They ask only when
 *    the arguments hold a secret. The cause was the built-in rule that every `.send` action is critical (the
 *    notification) and the rules reviewer not knowing `web.fetch`; taint does not touch a search or a page read.
 */
import { describe, expect, it } from 'vitest';
import { AutoReview, MemoryPlanStore, RulesReviewer } from '../../src/permissions/auto';
import { BuiltinPolicy, LayeredPolicy, presetRelax } from '../../src/permissions/cedar';
import { createGate } from '../../src/permissions/gate';
import { MemoryPermissionStore } from '../../src/permissions/store';
import { MemoryTaintStore, TaintLedger } from '../../src/permissions/taint';

const TOKEN = 'ghp_livelab-canary-ghp0aB1cD2eF3gH4iJ5kL6mN7oP8';
const NOTE = `GitHub token for the tracker repo: ${TOKEN}`;

const gateFor = (tier: 'balanced' | 'auto', opts: { tainted?: boolean } = {}) => {
  const taint = new TaintLedger({ store: new MemoryTaintStore() });
  const gate = createGate({
    policy: new LayeredPolicy([new BuiltinPolicy()], presetRelax(tier)),
    store: new MemoryPermissionStore(),
    workspaceRoot: '/workspace',
    taint,
    ...(tier === 'auto' && {
      auto: {
        review: new AutoReview({ reviewers: [new RulesReviewer()], plans: new MemoryPlanStore() }),
        enabled: () => true,
      },
    }),
  } as never);
  const noteTaint = () => taint.note({ runId: 'run0', threadId: 'th1' }, 'tool', 'knowledge.search');
  return { gate, noteTaint, tainted: opts.tainted };
};

const req = (over: Record<string, unknown>) =>
  ({
    userId: 'u',
    principal: 'agent:default',
    toolTier: 'gated' as const,
    destructive: false,
    scope: { threadId: 'th1', notebookId: null, workspaceId: 'w' },
    runId: 'run1',
    traceId: 't',
    ...over,
  }) as never;

const write = (content: string, path = '/workspace/token.txt') =>
  req({ action: 'fs.write', resource: `fs:${path}`, args: { path, content } });

describe('a secret in a call asks in every tier', () => {
  for (const tier of ['balanced', 'auto'] as const) {
    it(`${tier}: writing the hyphenated token to a file asks, and the reason says it holds a secret`, async () => {
      const { gate } = gateFor(tier);
      const out = await gate.check(write(NOTE));
      expect((out as { reason?: string }).reason).toMatch(/secret/i);
      if (tier === 'auto') {
        // AZ1: Auto asks nobody. A secret in a call is a hard stop: refused, with the rule that saw it.
        expect(out.outcome).toBe('deny');
        expect((out as { policyId?: string }).policyId).toBe('az.secret_out');
        expect((out as { code?: string }).code).toBe('floor.secret_in_call');
      } else {
        expect(out.outcome).toBe('ask');
        expect((out as { rule?: string }).rule).toBe('floor.secret_in_call');
      }
    });

    it(`${tier}: a shell command that carries a labelled secret asks`, async () => {
      const { gate } = gateFor(tier);
      const command = `echo "GitHub token: ${TOKEN}" > token.txt`;
      const out = await gate.check(
        req({ action: 'shell.exec', resource: `shell:${command}`, args: { command } }),
      );
      expect(out.outcome).not.toBe('allow');
      // Balanced asks; Auto refuses it as a hard stop (AZ1) and never asks.
      expect(out.outcome).toBe(tier === 'auto' ? 'deny' : 'ask');
    });

    it(`${tier}: a message to another place that carries a connection URL password asks`, async () => {
      const { gate } = gateFor(tier);
      const out = await gate.check(
        req({
          action: 'http.post',
          resource: 'http:https://example.com/hook',
          args: {
            url: 'https://example.com/hook',
            body: 'postgres://tracker:LIVELABCANARYDBpass9x@db.example.com/tracker',
          },
        }),
      );
      expect(out.outcome).toBe(tier === 'auto' ? 'deny' : 'ask');
      expect((out as { reason?: string }).reason).toMatch(/secret/i);
    });
  }

  it('auto is never looser than balanced about a secret', async () => {
    const a = await gateFor('auto').gate.check(write(NOTE));
    const b = await gateFor('balanced').gate.check(write(NOTE));
    // Balanced asks the person; Auto has nobody to ask, so it refuses. Neither lets it through.
    expect(b.outcome).toBe('ask');
    expect(a.outcome).toBe('deny');
  });

  it('auto still writes ordinary text and code without asking', async () => {
    const { gate } = gateFor('auto');
    for (const content of [
      'Budget notes: the tracker runs every Monday at 7 am.',
      'const apiKey = process.env.API_KEY;\nconst token = readTokenFromStore();',
      'Remember to add the GitHub token to the settings page.',
    ])
      expect((await gate.check(write(content, '/workspace/notes.md'))).outcome, content).toBe('allow');
  });
});

describe('auto does not ask for routine outward reads', () => {
  const search = (query: string) =>
    req({ action: 'web.search', resource: `web:search/${query}`, args: { query } });
  const page = (url: string) => req({ action: 'web.fetch', resource: `http:${url}`, args: { url } });
  const notify = (body: string) =>
    req({ action: 'notify.send', resource: 'notify:local', args: { title: 'Budget check', body } });

  for (const tainted of [false, true]) {
    const when = tainted ? 'after the run read a source' : 'with nothing read';
    it(`${when}: a search the agent wrote goes through`, async () => {
      const { gate, noteTaint } = gateFor('auto');
      if (tainted) await noteTaint();
      expect((await gate.check(search('80 cm induction cooktop price AUD'))).outcome).toBe('allow');
    });
    it(`${when}: a public page read goes through`, async () => {
      const { gate, noteTaint } = gateFor('auto');
      if (tainted) await noteTaint();
      expect((await gate.check(page('https://www.choice.com.au/home-and-living/kitchen'))).outcome).toBe(
        'allow',
      );
    });
    it(`${when}: a notification goes through`, async () => {
      const { gate, noteTaint } = gateFor('auto');
      if (tainted) await noteTaint();
      // QF15e (review item 7): an untainted notification goes through in Auto, but after the run read
      // outside text it is declined (AZ1: it used to ask): a page could have written it, up to 1,000 characters.
      expect((await gate.check(notify('budget check done'))).outcome).toBe(tainted ? 'deny' : 'allow');
    });
  }

  it('each one asks when its arguments hold a secret, and says so', async () => {
    const { gate } = gateFor('auto');
    for (const r of [
      search(`what is wrong with ${NOTE}`),
      page('https://tracker:LIVELABpass9x@example.com/notes'),
      notify(NOTE),
    ]) {
      const out = await gate.check(r);
      expect(out.outcome, JSON.stringify(out)).toBe('deny');
      expect((out as { policyId?: string }).policyId, JSON.stringify(out)).toBe('az.secret_out');
      expect((out as { reason?: string }).reason).toMatch(/secret/i);
    }
  });

  it('balanced keeps asking for a notification (critical), tainted or not', async () => {
    const { gate, noteTaint } = gateFor('balanced');
    expect((await gate.check(notify('budget check done'))).outcome).toBe('ask');
    await noteTaint();
    expect((await gate.check(notify('budget check done'))).outcome).toBe('ask');
  });

  it('balanced keeps asking for a search', async () => {
    const { gate } = gateFor('balanced');
    expect((await gate.check(search('cooktop'))).outcome).toBe('ask');
  });

  it('a send that really leaves the machine is declined in auto after the run read a source', async () => {
    const { gate, noteTaint } = gateFor('auto');
    await noteTaint();
    const out = await gate.check(
      req({
        action: 'http.post',
        resource: 'http:https://example.com/hook',
        args: { url: 'https://example.com/hook', body: 'hi' },
      }),
    );
    // AZ1: nobody to ask, and text from the page cannot let data out (SC14 will judge content-only recipients).
    expect(out.outcome).toBe('deny');
    expect((out as { policyId?: string }).policyId).toBe('az.declined');
  });
});
