/**
 * ------------------------------------------------------------------
 *  Title    |  surface_emit, the tool a model asks or shows with
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §2
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Let a model ask the person to choose, fill something in,
 *           |  compare things or follow an offered action with a small
 *           |  typed surface, and have Core check that it earns its
 *           |  place before the person ever sees it.
 *  How      |  A built-in tool like diagram_emit: the conductor runs it
 *           |  only after the permission gate allowed the call (action
 *           |  surface.emit, resource surface:thread/<id>, routine: it
 *           |  stores text in Ancile's own database). The schema never
 *           |  changes shape ({ kind, spec? }), so a new kind never
 *           |  changes the tools block. A call with a kind and no spec
 *           |  returns that kind's guide; "?" returns the index. A spec
 *           |  is checked with no model call (a private notebook sends
 *           |  nothing anywhere to have it checked). A first failure
 *           |  returns the exact problems and the guide; a second in the
 *           |  same run says stop and use words and refuses that kind
 *           |  for the rest of the run. A pass stores the surface and
 *           |  returns the block the answer puts where it belongs. A
 *           |  question with `wait` pauses the run through `hold` (see
 *           |  ask.ts) and this tool then returns the answer, or says
 *           |  the default was used.
 *  Note     |  Text in a spec comes from models, repositories and the
 *           |  web. It is stored as data and drawn as a text node;
 *           |  nothing here reads it as an instruction.
 * ------------------------------------------------------------------
 */

import {
  canvasOffered,
  DEFAULT_LIVE_CANVAS,
  isSurfaceKind,
  isViewKind,
  normaliseSurfaceCall,
  SURFACE_CATALOG,
  SURFACE_FENCE,
  type Surface,
  type SurfaceCardsMode,
  surfaceGuide,
  surfaceIndex,
  surfaceProblemsText,
  surfaceToolDescription,
} from '@nvx/contracts';
import type { ToolScope, ToolSpec } from '../tools/registry';
import type { SurfaceService } from './ask';
import type { KindHooks } from './live/hooks';
import type { Vetted } from './views/service';

export const SURFACE_EMIT_SCHEMA = {
  type: 'object',
  properties: {
    kind: {
      type: 'string',
      maxLength: 40,
      description: 'The kind of surface, or "?" for the index. With no spec you get that kind\'s guide.',
    },
    spec: { type: 'object', description: "The kind's fields, as its guide lists them." },
  },
  required: ['kind'],
  additionalProperties: false,
};

/** Runs that already had a surface refused, so the second refusal can say stop. Bounded. */
const MAX_TRACKED = 200;

const blockOf = (id: string) => `\`\`\`${SURFACE_FENCE}\n${id}\n\`\`\``;

/** What the model reads when it comes back to a surface that waited (or was shown). */
function resultFor(s: Surface, assumed?: unknown, note?: string): Record<string, unknown> {
  const base = { ok: true, surface_id: s.id, block: blockOf(s.id) };
  const put = `Put this block on its own lines in your answer where the surface belongs:\n${blockOf(s.id)}`;
  switch (s.status) {
    case 'answered':
      return {
        ...base,
        answered: true,
        answer: s.answer,
        what_to_do: `The person answered. Carry on with it. ${put}`,
      };
    case 'timed_out':
      return {
        ...base,
        timed_out: true,
        assumed: (s.spec as { default?: unknown }).default ?? null,
        what_to_do: `Nobody answered in time. Carry on with the default and say what you assumed. ${put}`,
      };
    case 'dismissed':
      return {
        ...base,
        dismissed: true,
        assumed: (s.spec as { default?: unknown }).default ?? null,
        what_to_do: `The person closed the question without answering. Carry on with the default and say what you assumed. ${put}`,
      };
    default:
      return {
        ...base,
        ...(assumed !== undefined && { assumed }),
        what_to_do: `${note ? `${note} ` : ''}Drawn and checked. ${put} Do not describe the same thing again in words.`,
      };
  }
}

export function surfaceTool(
  service: SurfaceService,
  hooks?: KindHooks,
  cards: SurfaceCardsMode = 'both',
  canvas: boolean = DEFAULT_LIVE_CANVAS,
): ToolSpec {
  const failures = new Map<string, number>();
  const refusedKinds = new Set<string>();
  const note = (key: string): number => {
    const n = (failures.get(key) ?? 0) + 1;
    failures.delete(key);
    failures.set(key, n);
    if (failures.size > MAX_TRACKED) failures.delete(failures.keys().next().value as string);
    return n;
  };

  return {
    name: 'surface_emit',
    description: surfaceToolDescription(cards, canvas), // CMP1, CMP1b: what the person lets a model draw
    inputSchema: SURFACE_EMIT_SCHEMA,
    action: 'surface.emit',
    tier: 'auto',
    destructive: false,
    // Stores text in Ancile's own database; run again after a crash it finds the surface it made (run and call id).
    idempotent: true,
    source: { kind: 'builtin' },
    // A question may wait for a person for as long as the autonomy tier allows; the run is paused, not the call.
    resource: (_args: unknown, scope?: ToolScope) => `surface:thread/${scope?.threadId ?? 'none'}`,
    hold: (args, ctx) => service.hold(normaliseSurfaceCall(args).call, ctx),
    async execute(given, ctx) {
      // The names models already use (title, select, plain string options) are read as ours before the check.
      const { call: raw, notes } = normaliseSurfaceCall(given);
      const args = (raw ?? {}) as { kind?: unknown; spec?: unknown };
      const kind = typeof args.kind === 'string' ? args.kind : '';
      if (kind === '?')
        return {
          ok: true,
          index: surfaceIndex([], cards, canvas),
          what_to_do: 'Send a kind alone to read its guide.',
        };
      // CMP1: the person turned custom cards off (Settings, Answers, Cards in answers).
      if (kind === 'compose' && cards === 'premade')
        return {
          ok: false,
          what_to_do:
            'Custom cards are turned off in Settings. Use one of the pre-made kinds, or say it in words.',
        };
      // CMP1b: a live canvas is a card the model writes, so it is off in Pre-made only and off with its own switch.
      if (kind === 'canvas' && !canvasOffered(cards, canvas))
        return {
          ok: false,
          what_to_do:
            cards === 'premade'
              ? 'Custom cards are turned off in Settings, so a live canvas is not drawn. Use one of the pre-made kinds, or say it in words.'
              : 'The live canvas is turned off in Settings. Draw a still card with compose (a sketch block draws diagrams and maps), or say it in words.',
        };
      if (isSurfaceKind(kind) && args.spec === undefined)
        return {
          ok: true,
          kind,
          guide: surfaceGuide(kind),
          what_to_do: 'Send the kind and its spec now, as the guide shows.',
        };

      const scope = { threadId: ctx.scope?.threadId ?? null, notebookId: ctx.scope?.notebookId ?? null };
      // A call run again after the question was answered (or timed out) finds its own surface.
      if (ctx.runId && ctx.callId) {
        const had = await service.deps.store.forCall(ctx.runId, ctx.callId);
        if (had) return resultFor(had);
      }
      const runKey = `${ctx.runId ?? ctx.callId ?? 'run'}`;
      const key = `${runKey}|${kind}`;
      if (refusedKinds.has(key))
        return {
          ok: false,
          what_to_do: `surface_emit is off for ${kind} for the rest of this answer. Say it in words.`,
        };
      let checked = await service.check(raw, scope, ctx.runId ?? null);
      // DI3b: a data kind is also held to the rules that need its data (run once here, no model asked).
      let vetted: Vetted | null = null;
      if (checked.ok && isViewKind(checked.call.kind)) {
        vetted = await service.vet(checked.call, { ...scope, runId: ctx.runId ?? null });
        if (vetted.call && vetted.problems.length === 0) checked = { ...checked, call: vetted.call };
        if (vetted.problems.length > 0) checked = { ok: false, problems: vetted.problems, more: 0 };
      }
      if (!checked.ok) {
        const tries = note(key);
        if (tries >= 2) refusedKinds.add(key);
        return {
          ok: false,
          problems: checked.problems,
          more: checked.more,
          ...(isSurfaceKind(kind) && tries < 2 && { guide: surfaceGuide(kind) }),
          what_to_do:
            tries >= 2
              ? `This is the second surface that did not pass. Do not call surface_emit again in this answer: say it in words.\n${surfaceProblemsText(checked)}`
              : `The surface was not drawn. Fix these and send the whole call again once:\n${surfaceProblemsText(checked)}`,
        };
      }
      failures.delete(key);
      const handled = await hooks?.before(checked.call, ctx); // DI3e: a plan moving, or changes of nothing
      if (handled) return handled;
      const admitted = await service.admit(checked.call, scope, ctx.runId ?? null);
      if (!admitted.ok) return { ok: false, what_to_do: admitted.why };
      const row = await service.store(checked.call, scope, ctx, null);
      if (vetted) void service.deps.views?.saved((checked.call.spec as { view: string }).view, vetted.saved);
      const more = await hooks?.stored(row, ctx); // DI3e: a plan starts its progress
      const result = resultFor(
        row,
        (checked.call.spec as { default?: unknown }).default,
        [admitted.mode === 'show' ? admitted.why : undefined, SURFACE_CATALOG[checked.call.kind].after, more]
          .filter(Boolean)
          .join(' ') || undefined,
      );
      // What was read differently from the spec as written (the usual names, then DI3b's view fields), so the model learns the shape.
      const readAs = [...notes, ...(checked.read_as ?? [])];
      return {
        ...result,
        ...(readAs.length && { read_as: readAs }),
        ...(vetted?.digest && { digest: vetted.digest }),
        ...(vetted?.digestRefused && { digest_refused: vetted.digestRefused }),
      };
    },
  };
}
