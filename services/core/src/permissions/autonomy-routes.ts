/**
 * ------------------------------------------------------------------
 *  Title    |  Autonomy tiers and Auto review: the routes
 *  Ref      |  spec R1 · docs/api.md (Autonomy tiers)
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Read which tier a thread runs under and why; set the
 *           |  tier for every private notebook, a notebook or a
 *           |  thread; set Auto review: the reviewer chain, your
 *           |  thresholds (stricter only), the per-run cap on model
 *           |  decisions, and your own rules (ask or block, previewed
 *           |  on recent decisions before they are saved).
 *  How      |  /permissions/autonomy/* changes are the paired
 *           |  browser's (SESSION_WRITES); /auto/* is the browser's on
 *           |  every method (SESSION_ALWAYS). Every change also takes
 *           |  an OwnerAction. The configuration is one settings key
 *           |  (auto.review_config), read once and kept in memory, so
 *           |  the gate and the ladder read it without waiting.
 *  Note     |  Nothing here can lower a floor: a rule cannot allow,
 *           |  a threshold cannot be looser than the built-in one, and
 *           |  the chain only chooses who is asked before the rules.
 * ------------------------------------------------------------------
 */

import {
  AncileError,
  AutoReviewConfig,
  DEFAULT_AUTO_REVIEW,
  PostAutoRule,
  PutAutonomyTier,
  PutAutoReviewConfig,
  thresholdIsStricter,
} from '@nvx/contracts';
import { Hono } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../app';
import { body } from '../http/body';
import { type OwnerAction, ownerOf, requireOwnerAction } from '../http/owner';
import { notFound } from '../obs/errors';
import type { SettingsStore } from '../settings';
import type { Autonomy } from './tiers';
import { type PastDecision, previewRule, readRule } from './userRules';

/** The settings key Auto review is kept under. */
export const AUTO_REVIEW_SETTING = 'auto.review_config';

/** Auto review as set, kept in memory for the gate and the ladder; written through the settings store. */
export class AutoReviewSettings {
  private cfg: AutoReviewConfig = structuredClone(DEFAULT_AUTO_REVIEW);

  constructor(private readonly settings: SettingsStore) {}

  async load(): Promise<void> {
    const saved = await this.settings.get<unknown>(AUTO_REVIEW_SETTING).catch(() => undefined);
    const parsed = AutoReviewConfig.safeParse(saved);
    // A saved value that no longer reads keeps the built-in chain: never a looser one.
    this.cfg = parsed.success ? parsed.data : structuredClone(DEFAULT_AUTO_REVIEW);
  }

  current(): AutoReviewConfig {
    return this.cfg;
  }

  async save(next: AutoReviewConfig, owner: OwnerAction | null): Promise<AutoReviewConfig> {
    requireOwnerAction(owner, 'Auto review can only be changed by you.');
    const parsed = AutoReviewConfig.parse(next);
    if (!thresholdIsStricter(parsed.thresholds.auto)) throw looser();
    await this.settings.set(AUTO_REVIEW_SETTING, parsed);
    this.cfg = parsed;
    return parsed;
  }
}

const looser = () =>
  new AncileError({
    code: 'auto.threshold_looser',
    title: 'A threshold can only be stricter',
    hint: 'The reviewer must be at least 90% sure a step fits and at most 10% that it is an injection. Raise the first or lower the second.',
    status: 422,
    errorClass: 'permanent',
  });

export interface AutonomyRouteDeps {
  autonomy: Autonomy;
  review: AutoReviewSettings;
  /** Is this thread or notebook private (its effective scope)? */
  privateOf(q: { threadId: string | null; notebookId: string | null }): Promise<boolean>;
  /** The notebook a thread is in, when only the thread is named. */
  notebookOf?(threadId: string): Promise<string | null>;
  /** Recent decisions for a rule's preview (the decision log). */
  recentDecisions(limit: number): Promise<PastDecision[]>;
}

/** How many recent decisions a rule's preview replays. */
export const RULE_PREVIEW_DECISIONS = 500;

export function autonomyRoutes(deps: AutonomyRouteDeps) {
  const r = new Hono<AppEnv>();
  const owner = (c: Parameters<typeof ownerOf>[0]) => ownerOf(c, 'A tier can only be set by you.');

  /** The tier a thread (or notebook) runs under, and the scope that decided it. */
  r.get('/permissions/autonomy', async (c) => {
    const threadId = c.req.query('thread_id') || null;
    let notebookId = c.req.query('notebook_id') || null;
    if (threadId && !notebookId && deps.notebookOf)
      notebookId = await deps.notebookOf(threadId).catch(() => null);
    // A scope nobody can read counts as private: the stricter tier shows, never a looser one.
    const isPrivate = await deps.privateOf({ threadId, notebookId }).catch(() => true);
    return c.json({ ...deps.autonomy.for({ threadId, notebookId, private: isPrivate }), private: isPrivate });
  });

  r.get('/permissions/autonomy/settings', (c) => c.json(deps.autonomy.settings()));

  r.put('/permissions/autonomy/private', async (c) => {
    const { tier } = await body(c, PutAutonomyTier);
    return c.json(await deps.autonomy.set('private', null, tier, owner(c)));
  });
  r.put('/permissions/autonomy/notebooks/:id', async (c) => {
    const { tier } = await body(c, PutAutonomyTier);
    return c.json(await deps.autonomy.set('notebook', c.req.param('id'), tier, owner(c)));
  });
  r.put('/permissions/autonomy/threads/:id', async (c) => {
    const { tier } = await body(c, PutAutonomyTier);
    return c.json(await deps.autonomy.set('thread', c.req.param('id'), tier, owner(c)));
  });

  /* ---- Auto review ---- */

  r.get('/auto/review-config', (c) => c.json(deps.review.current()));

  r.put('/auto/review-config', async (c) => {
    const req = await body(c, PutAutoReviewConfig);
    const cur = deps.review.current();
    const next: AutoReviewConfig = {
      chain: req.chain ?? cur.chain,
      thresholds: req.thresholds ?? cur.thresholds,
      caps: req.caps ?? cur.caps,
      rules: cur.rules,
    };
    return c.json(await deps.review.save(next, ownerOf(c, 'Auto review can only be changed by you.')));
  });

  /** What a rule would have changed on recent decisions, before it is saved. */
  r.post('/auto/rules/preview', async (c) => {
    const { rule } = await body(c, PostAutoRule);
    const draft = readRule(rule);
    return c.json(previewRule(draft, await deps.recentDecisions(RULE_PREVIEW_DECISIONS)));
  });

  r.post('/auto/rules', async (c) => {
    const req = await body(c, PostAutoRule);
    const who = ownerOf(c, 'Auto review can only be changed by you.');
    const rule = readRule(req.rule);
    const preview = previewRule(rule, await deps.recentDecisions(RULE_PREVIEW_DECISIONS));
    if (preview.blocks_everything && !req.confirm_broad)
      throw new AncileError({
        code: 'auto.rule_too_broad',
        title: 'This rule would stop nearly everything',
        hint: `It covers ${preview.matched} of the last ${preview.total} decisions. Narrow its action or pattern, or confirm that you mean it.`,
        status: 422,
        errorClass: 'permanent',
      });
    const cur = deps.review.current();
    const saved = await deps.review.save({ ...cur, rules: [...cur.rules, rule] }, who);
    return c.json({ rule, preview, config: saved }, 201);
  });

  r.patch('/auto/rules/:id', async (c) => {
    const { enabled } = await body(c, z.object({ enabled: z.boolean() }).strict());
    const cur = deps.review.current();
    if (!cur.rules.some((x) => x.id === c.req.param('id'))) throw notFound('That rule');
    const rules = cur.rules.map((x) => (x.id === c.req.param('id') ? { ...x, enabled } : x));
    return c.json(
      await deps.review.save({ ...cur, rules }, ownerOf(c, 'Auto review can only be changed by you.')),
    );
  });

  r.delete('/auto/rules/:id', async (c) => {
    const cur = deps.review.current();
    if (!cur.rules.some((x) => x.id === c.req.param('id'))) throw notFound('That rule');
    const rules = cur.rules.filter((x) => x.id !== c.req.param('id'));
    return c.json(
      await deps.review.save({ ...cur, rules }, ownerOf(c, 'Auto review can only be changed by you.')),
    );
  });

  return r;
}
