/**
 * ------------------------------------------------------------------
 *  Title    |  The surface host
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §3, §8
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Draw one stored surface in its one fixed frame, with the
 *           |  kind's own component inside, and take the person's
 *           |  answer. The host is also where a free view's frame
 *           |  will mount later, under the same provenance line.
 *  How      |  The stored call is compiled to A2UI 1.0 messages
 *           |  (contracts/surface-wire.ts) and fed to a processor; the
 *           |  kind reads components by id and data by path. A stored
 *           |  surface is checked again before it is drawn (one that
 *           |  fails is not drawn). The frame is the same for every
 *           |  surface and not like the permission prompt's: a hairline,
 *           |  a surface tint, a provenance line that is always there
 *           |  ("Asked by the model", or "From NVX Ancile") and one
 *           |  quiet state line. While an approval is open in the
 *           |  thread the question cannot be answered (Core says so and
 *           |  so does the frame), so a surface can never pass for or
 *           |  sit in front of the gate. Hostile text is only ever a
 *           |  text node.
 *  Note     |  A diagram is the DI1 viewer, registered here as the
 *           |  `diagram` kind. Part B adds the data kinds beside it.
 * ------------------------------------------------------------------
 */

import {
  type A2uiMessage,
  CANVAS_LIMITS,
  type CanvasSpec,
  checkSurface,
  compileSurface,
  drawableViews,
  SURFACE_TAINTED_LINE,
  type Surface,
  type SurfaceAnswer,
  type SurfaceChoiceOption,
  updateDataModel,
} from '@nvx/contracts';
import { ALL_ACTIONS } from '@nvx/contracts/key-actions-registry';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { ProvenanceMenu } from './a2ui/ProvenanceMenu';
import { provenanceOf } from './a2ui/provenance';
import { runSurfaceAction } from './actions';
import { ActionCard } from './kinds/ActionCard';
import { Choices } from './kinds/Choices';
import { Compare } from './kinds/Compare';
import { Form } from './kinds/Form';
import { Memory } from './kinds/Memory';
import { Schedule } from './kinds/Schedule';
import type { KindProps } from './kinds/types';
import { coreLasting, type LastingClient } from './lasting/api';
import { useSurfaceMotion } from './motion';
import { SurfaceProcessor } from './processor';
import { NO_FLIGHT, useSurfaceStore } from './store';
import { useViewData, type ViewSeed } from './useViewData';

const DiagramView = lazy(() => import('../diagrams/DiagramView').then((m) => ({ default: m.DiagramView })));
// DI3e: the kinds that live with a run (a plan, the changes it made) load when first drawn.
const PlanKind = lazy(() => import('./kinds/Plan').then((m) => ({ default: m.Plan })));
const ChangesKind = lazy(() => import('./kinds/Changes').then((m) => ({ default: m.Changes })));

/** Who made what the frame holds: a plan is the model's own words, the changes are NVX Ancile's reading of the folder. */
const frameProvenance = (s: Surface) => (s.kind === 'changes' ? 'From NVX Ancile' : provenanceOf(s));
// DI3b: the data kinds load with the first one drawn (the chart marks with the first chart).
const Chart = lazy(() => import('./kinds/Chart').then((m) => ({ default: m.Chart })));
const ComposeKind = lazy(() => import('./kinds/Compose').then((m) => ({ default: m.Compose }))); // CMP1
const CanvasKind = lazy(() => import('./kinds/Canvas').then((m) => ({ default: m.Canvas }))); // CMP1b
const DataTable = lazy(() => import('./kinds/Table').then((m) => ({ default: m.Table })));
const TimelineView = lazy(() => import('./kinds/Timeline').then((m) => ({ default: m.Timeline })));
const FiguresView = lazy(() => import('./kinds/Figures').then((m) => ({ default: m.Figures })));

const registry = new Map(ALL_ACTIONS.map((a) => [a.id, a]));
const ACTIONS = {
  has: (id: string) => registry.has(id),
  destructive: (id: string) => {
    const a = registry.get(id);
    return !!a && (a.group === 'destructive' || a.risk === 'delete');
  },
};

/** 12-hour time, as the person reads it ("4:32 pm"). */
const clock = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true });

export type SendAnswer = (
  id: string,
  body: { answer?: SurfaceAnswer; dismissed?: boolean },
) => Promise<Surface>;

/** What a surface that did not pass its checks says, in the frame's place. */
export function SurfaceProblems({
  problems,
  more = 0,
}: {
  problems: readonly { message: string }[];
  more?: number;
}) {
  return (
    <figure className="sf" data-state="failed">
      <figcaption className="sf__state" role="alert">
        This did not pass its checks, so it is not drawn. Ask again.
      </figcaption>
      <ul className="sf__problems">
        {problems.map((p) => (
          <li key={p.message}>{p.message}</li>
        ))}
        {more ? <li>{`and ${more} more`}</li> : null}
      </ul>
    </figure>
  );
}

/** What it says of itself, in one quiet line. Null when the surface is just shown. */
function stateLine(s: Surface, quiet = false): string | null {
  // In Keystone's bar nothing waits and no default is used: a choice is answered or left, so there is nothing to say.
  if (s.status === 'waiting' && quiet) return null;
  if (s.status === 'waiting')
    return s.behind_gate
      ? 'A permission question is open above. Answer it first, then this one.'
      : `Waiting for your answer. If you don't answer${s.deadline ? ` by ${clock(s.deadline)}` : ''}, the default is used.`;
  if (s.status === 'answered') return 'Answered.';
  if (s.status === 'timed_out') return 'Nobody answered in time, so the default was used.';
  if (s.status === 'dismissed') return 'Closed without an answer, so the default was used.';
  return null;
}

/** The label of what was picked, for the line under an answered question (ids go back; words are shown). */
function pickedWords(s: Surface): string | null {
  const a = s.answer;
  if (!a || s.kind !== 'choices') return null;
  const opts = (s.spec.options ?? []) as SurfaceChoiceOption[];
  const ids = Array.isArray(a.picked) ? a.picked : a.picked ? [a.picked] : [];
  const words = ids.map((id) => opts.find((o) => o.id === id)?.label ?? id);
  if (a.other) words.push(a.other);
  return words.length ? words.join(', ') : null;
}

/**
 * DI3b: a chart, table, timeline or figures reads its data from Core by view, only while it is on screen. The
 * query lives here, not in the host, so a question or a form never needs one.
 */
function BoundData({
  surface,
  props,
  direct,
  seed,
  Kind,
}: {
  surface: Surface;
  props: KindProps;
  direct: boolean | undefined;
  seed: ViewSeed | undefined;
  Kind: React.ComponentType<KindProps>;
}) {
  const view = useViewData(surface, props.p, { direct, seed });
  return <Kind {...props} view={view} />;
}

/** How a press on an action card is decided: Core's permission gate by default. */
export type PressAction = (
  id: string,
  actionId: string,
) => Promise<{ outcome: 'allow' | 'ask' | 'deny'; reason?: string }>;

export function SurfaceHost({
  surface,
  onSettled,
  send,
  press,
  quiet,
  lasting,
  direct,
  seed,
}: {
  surface: Surface;
  /** The new state of the surface once Core has taken the answer. */
  onSettled?(s: Surface): void;
  /** How an answer is sent: Core's route by default. */
  send?: SendAnswer;
  press?: PressAction;
  /** Drawn in Keystone's bar (DI3c): no waiting line, because nothing waits there. */
  quiet?: boolean;
  /** DI3f: how a schedule or memory card reads itself and sends its presses: Core's routes by default. */
  lasting?: LastingClient;
  /** A surface the Cockpit made itself (surfaceFor): its data is asked of Core by view, not by a stored id. */
  direct?: boolean;
  /** A story or a test hands the data in place of Core: the answer, or the state it is in. */
  seed?: ViewSeed;
}) {
  const [note, setNote] = useState<string | null>(null);
  const flight = useSurfaceStore((st) => st.flights[surface.id]) ?? NO_FLIGHT;
  // VB1: the frame arrives, a chart draws in, a state change settles (motion.ts reads the kinds' own markup).
  const frameRef = useRef<HTMLElement>(null);
  useSurfaceMotion(frameRef, surface.id);

  // A stored surface is checked again before it is drawn, as a diagram is.
  const checked = useMemo(
    () =>
      checkSurface(
        { kind: surface.kind, spec: surface.spec },
        // The lookups Core draws with no model (weather, stock prices) are views here too.
        { byPerson: true, actions: ACTIONS, tainted: surface.tainted, views: drawableViews },
      ),
    [surface.kind, surface.spec, surface.tainted],
  );

  // The processor belongs to this surface (the block keys the host by id); later changes arrive as messages below.
  const [p] = useState(() => {
    const proc = new SurfaceProcessor();
    proc.apply(compileSurface(surface));
    return proc;
  });

  // What Core now holds (an answer given in another window, the clock running out) reaches the processor as a message.
  useEffect(() => {
    const a = surface.answer;
    const msgs: A2uiMessage[] = [];
    if (surface.status === 'answered' && a) {
      if (a.picked !== undefined) msgs.push(updateDataModel(surface.id, '/picked', a.picked));
      if (a.values !== undefined) msgs.push(updateDataModel(surface.id, '/values', a.values));
    }
    for (const m of msgs) p.apply(m);
  }, [surface.id, surface.status, surface.answer, p]);

  if (!checked.ok) return <SurfaceProblems problems={checked.problems} more={checked.more} />;

  // A form or choices the model only showed is answered too: the answer goes back as the next message.
  const shownQuestion = surface.status === 'shown' && (surface.kind === 'choices' || surface.kind === 'form');
  const interactive = (surface.status === 'waiting' && !surface.behind_gate) || shownQuestion;
  const line = stateLine(surface, quiet);
  const words = surface.status === 'answered' ? pickedWords(surface) : null;
  const sendIt = send ?? ((id, body) => import('./api').then((m) => m.answerSurface(id, body)));
  const store = useSurfaceStore.getState();

  const submit = (body: { answer?: SurfaceAnswer; dismissed?: boolean }) => {
    if (!store.begin(surface.id)) return;
    sendIt(surface.id, body).then(
      (next) => {
        store.done(surface.id);
        onSettled?.(next);
      },
      (err: unknown) =>
        store.fail(
          surface.id,
          (err as { hint?: string; title?: string })?.hint ??
            (err as { title?: string })?.title ??
            'That did not go through. Try again.',
        ),
    );
  };

  const props: KindProps = {
    p,
    interactive,
    waiting: surface.status === 'waiting',
    sending: flight.sending,
    onAnswer: (answer) => submit({ answer }),
    onDismiss: () => submit({ dismissed: true }),
    // A press asks the permission gate first (with the run's own taint), on the registry action it names.
    onAct: (actionId, registryId) => {
      const decide = press ?? ((id, a) => import('./api').then((m) => m.pressSurface(id, a)));
      decide(surface.id, actionId).then(
        (d) => {
          if (d.outcome === 'ask') {
            setNote(`NVX Ancile needs your approval first. ${d.reason ?? ''}`.trim());
            return;
          }
          if (d.outcome === 'deny') {
            setNote(d.reason ?? 'That is not allowed here.');
            return;
          }
          void runSurfaceAction(registryId).then((ran) => {
            // A card the model laid out (compose) is not a question: running its action settles nothing.
            if (ran && surface.kind !== 'action') setNote('Done.');
            else if (ran) submit({ answer: { acted: actionId } });
            else setNote('This cannot be done from here yet. Use Keystone to do it yourself.');
          });
        },
        () => setNote('This cannot be done from here yet. Use Keystone to do it yourself.'),
      );
    },
  };

  let body: React.ReactNode;
  switch (surface.kind) {
    case 'choices':
      body = <Choices {...props} />;
      break;
    case 'form':
      body = <Form {...props} />;
      break;
    case 'compare':
      body = <Compare {...props} />;
      break;
    case 'action':
      body = <ActionCard {...props} />;
      break;
    case 'schedule': // DI3f: made only by the person's press
      body = <Schedule surface={surface} client={lasting ?? coreLasting} />;
      break;
    case 'memory': // DI3f: kept only by the person's press
      body = <Memory surface={surface} client={lasting ?? coreLasting} />;
      break;
    case 'chart':
    case 'table':
    case 'timeline':
    case 'figures': {
      const Kind = { chart: Chart, table: DataTable, timeline: TimelineView, figures: FiguresView }[
        surface.kind
      ];
      body = (
        <Suspense fallback={<div className="sf__wait" style={{ height: 120 }} />}>
          <BoundData surface={surface} props={props} direct={direct} seed={seed} Kind={Kind} />
        </Suspense>
      );
      break;
    }
    case 'compose': // CMP1: a card the model laid out, from the checked tree
      body = (
        <Suspense fallback={<div className="sf__wait" style={{ height: 96 }} />}>
          <ComposeKind
            surface={surface}
            spec={checked.call.spec as never}
            busy={flight.sending}
            onAct={(blockId, registryId) => props.onAct(blockId, registryId)}
          />
        </Suspense>
      );
      break;
    case 'canvas': {
      // CMP1b: a live page the model wrote, in the artifact sandbox; the checker has already refused one that could not run.
      const page = checked.call.spec as CanvasSpec;
      body = (
        <Suspense
          fallback={
            <div className="sf__wait" style={{ height: page.height ?? CANVAS_LIMITS.heightDefault }} />
          }
        >
          <CanvasKind surface={surface} spec={page} />
        </Suspense>
      );
      break;
    }
    case 'diagram':
      body = (
        <Suspense fallback={<div className="sf__wait" style={{ height: 180 }} />}>
          <DiagramView spec={checked.call.spec as never} nudges={{}} onNudges={() => undefined} />
        </Suspense>
      );
      break;
    // DI3e: work in progress. Each is drawn from what Core reads now (`/live`), in its own chunk.
    case 'plan':
    case 'changes': {
      const Work = surface.kind === 'plan' ? PlanKind : ChangesKind;
      body = (
        <Suspense fallback={<div className="sf__wait" style={{ height: 72 }} />}>
          <Work {...props} />
        </Suspense>
      );
      break;
    }
    default:
      body = <p className="sf__note">This kind of surface is not drawn yet.</p>;
  }

  return (
    <figure
      ref={frameRef}
      className="sf"
      data-kind={surface.kind}
      data-state={surface.status}
      data-behind-gate={surface.behind_gate ? '' : undefined}
      aria-busy={flight.sending || undefined}
    >
      <figcaption className="sf__prov" data-text="meta">
        {frameProvenance(surface)}
        {surface.private ? ' · stays on this computer' : ''}
        {(surface.kind === 'action' || surface.kind === 'schedule' || surface.kind === 'memory') &&
        surface.tainted ? (
          <>
            {' · '}
            <span>{SURFACE_TAINTED_LINE}</span>
          </>
        ) : null}
        <ProvenanceMenu surfaceId={surface.id} />
      </figcaption>
      {body}
      {words ? <p className="sf__answer">{`You chose: ${words}`}</p> : null}
      {line ? (
        <p className="sf__state" role="status">
          {line}
        </p>
      ) : null}
      {flight.error ? (
        <p className="sf__state sf__state--bad" role="alert">
          {flight.error}
        </p>
      ) : null}
      {note ? <p className="sf__state">{note}</p> : null}
    </figure>
  );
}
