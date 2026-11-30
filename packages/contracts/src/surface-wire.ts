/**
 * ------------------------------------------------------------------
 *  Title    |  Surfaces on the inside wire: A2UI 1.0 messages
 *  Ref      |  roadmap DI1, GU1 · spec DI3 §1.3
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  Say a stored surface the way A2UI 1.0 says a surface
 *           |  (a create message, patches by JSON Pointer, a delete),
 *           |  so the Cockpit's small processor and any A2UI client
 *           |  read the same messages. The model never writes these:
 *           |  it writes { kind, spec }, and code compiles the rest.
 *  How      |  compileSurface(surface) makes one `createSurface`
 *           |  message against Ancile's catalogue id: the root
 *           |  component named by kind, its values bound with
 *           |  `{ "@path": "/..." }` into a data model that holds the
 *           |  spec's data, and the person's reply as an `action`
 *           |  event. Our extras (who made it, whether the run waits,
 *           |  private, tainted) ride in `metadata.extensions` under
 *           |  `sh_nvx_ancile_*` names, as the protocol allows.
 *           |  updateDataModel and deleteSurface build the other two
 *           |  life-cycle messages. The shapes follow the pinned
 *           |  schema fixtures in test/fixtures/a2ui-1.0.
 *  Note     |  A2UI's own renderer and basic catalogue are not used.
 *           |  Lowering to the basic catalogue and A2UI coming in
 *           |  belong to XP7 (not this part). A2UI is Apache-2.0; its
 *           |  schemas are studied, credited in NOTICE.md.
 * ------------------------------------------------------------------
 */

import { SURFACE_CATALOG_ID, SURFACE_CATALOG_VERSION, type Surface } from './surface';
import { type CanvasSpec, canvasWire } from './surface-kinds/canvas';
import { changesWire } from './surface-kinds/changes';
import { composeWire } from './surface-kinds/compose';
import { type MemorySpec, memoryWire } from './surface-kinds/memory';
import { planWire } from './surface-kinds/plan';
import { type ScheduleSpec, scheduleWire } from './surface-kinds/schedule';

export const A2UI_VERSION = '1.0';

export interface A2uiComponent {
  id: string;
  component: string;
  [prop: string]: unknown;
}

export interface A2uiCreateSurface {
  version: typeof A2UI_VERSION;
  createSurface: {
    surfaceId: string;
    /** Ours always write these; a message from outside (XP7a) may leave them out, and the processor reads them as optional. */
    catalogId?: string;
    components: A2uiComponent[];
    dataModel?: Record<string, unknown>;
    metadata?: { extensions: Record<string, unknown> };
  };
}
export interface A2uiUpdateComponents {
  version: typeof A2UI_VERSION;
  updateComponents: { surfaceId: string; components: A2uiComponent[] };
}
export interface A2uiUpdateDataModel {
  version: typeof A2UI_VERSION;
  updateDataModel: { surfaceId: string; path?: string; value: unknown };
}
export interface A2uiDeleteSurface {
  version: typeof A2UI_VERSION;
  deleteSurface: { surfaceId: string };
}
export type A2uiMessage = A2uiCreateSurface | A2uiUpdateComponents | A2uiUpdateDataModel | A2uiDeleteSurface;

/** The renderer's reply to the agent: A2UI's `action`, with the context already resolved. */
export interface A2uiAction {
  version: typeof A2UI_VERSION;
  action: {
    name: string;
    surfaceId: string;
    sourceComponentId: string;
    timestamp: string;
    context: Record<string, unknown>;
  };
}

const bind = (path: string) => ({ '@path': path });

/** The root component and data model for a kind. Values live in the data model; the component binds to them. */
function body(
  kind: string,
  spec: Record<string, unknown>,
): { root: { component: string; [prop: string]: unknown }; data: Record<string, unknown> } {
  // biome-ignore lint/suspicious/noExplicitAny: a spec of any kind was checked before it was stored; each branch reads only its own fields
  const s = spec as Record<string, any>;
  switch (kind) {
    case 'choices':
      return {
        root: {
          component: 'Choices',
          ask: s.ask,
          pick: s.pick ?? 'one',
          other: s.other === true,
          options: bind('/options'),
          value: bind('/picked'),
          ...(s.tune && { tune: bind('/tune') }),
          action: {
            event: {
              name: 'answer',
              context: {
                picked: bind('/picked'),
                other: bind('/other'),
                ...(s.tune && { tune: bind('/tune/value') }),
              },
            },
          },
        },
        data: {
          options: s.options,
          picked: s.default ?? (s.pick === 'many' ? [] : null),
          other: '',
          ...(s.tune && { tune: s.tune }),
        },
      };
    case 'form': {
      const values: Record<string, unknown> = { ...(s.default ?? {}) };
      for (const f of s.fields ?? [])
        if (values[f.id] === undefined && f.value !== undefined) values[f.id] = f.value;
      return {
        root: {
          component: 'Form',
          ask: s.ask,
          submit: s.submit,
          fields: bind('/fields'),
          values: bind('/values'),
          action: { event: { name: 'answer', context: { values: bind('/values') } } },
        },
        data: { fields: s.fields, values },
      };
    }
    case 'compare':
      return {
        root: {
          component: 'Compare',
          ...(s.title && { title: s.title }),
          ...(s.note && { note: s.note }),
          attributes: bind('/attributes'),
          items: bind('/items'),
        },
        data: { attributes: s.attributes, items: s.items },
      };
    case 'action':
      return {
        root: {
          component: 'Action',
          title: s.title,
          why: s.why,
          actions: bind('/actions'),
          action: { event: { name: 'act', context: { acted: bind('/acted') } } },
        },
        data: { actions: s.actions, acted: null },
      };
    case 'plan':
      return planWire(spec);
    case 'changes':
      return changesWire(spec);
    case 'schedule': // DI3f
      return scheduleWire(spec as ScheduleSpec);
    case 'memory': // DI3f
      return memoryWire(spec as MemorySpec);
    case 'compose': // CMP1
      return composeWire(spec);
    case 'canvas': // CMP1b
      return canvasWire(spec as unknown as CanvasSpec);
    case 'chart':
    case 'table':
    case 'timeline':
    case 'figures':
      // DI3b: the model's spec holds a view and its params, never a row. Core fills `/data` when the surface is
      // drawn (an `updateDataModel` at that path), so a change to the data re-renders only what reads it.
      return {
        root: {
          component: kind[0]?.toUpperCase() + kind.slice(1),
          view: s.view,
          params: s.params ?? {},
          ...(s.question && { question: s.question }),
          ...(s.mark && { mark: s.mark }),
          ...(s.lead && { lead: s.lead }),
          ...(s.split && { split: s.split }),
          ...(s.columns && { columns: s.columns }),
          ...(s.sort && { sort: s.sort }),
          ...(s.note && { note: s.note }),
          data: bind('/data'),
        },
        data: { data: null },
      };
    default:
      return { root: { component: 'Diagram', spec: bind('/diagram') }, data: { diagram: s } };
  }
}

/** A stored surface as the one message that creates it. */
export function compileSurface(
  s: Pick<Surface, 'id' | 'kind' | 'spec' | 'source' | 'run_id' | 'wait' | 'private' | 'tainted'>,
): A2uiCreateSurface & {
  createSurface: Required<Pick<A2uiCreateSurface['createSurface'], 'catalogId' | 'dataModel' | 'metadata'>>;
} {
  const { root, data } = body(s.kind, s.spec);
  return {
    version: A2UI_VERSION,
    createSurface: {
      surfaceId: s.id,
      catalogId: SURFACE_CATALOG_ID,
      components: [{ id: 'root', ...root }],
      dataModel: data,
      metadata: {
        extensions: {
          sh_nvx_ancile_origin: { by: s.source, run: s.run_id },
          sh_nvx_ancile_wait: s.wait,
          sh_nvx_ancile_private: s.private,
          sh_nvx_ancile_taint: s.tainted,
          sh_nvx_ancile_catalog: SURFACE_CATALOG_VERSION,
        },
      },
    },
  };
}

export const updateDataModel = (surfaceId: string, path: string, value: unknown): A2uiUpdateDataModel => ({
  version: A2UI_VERSION,
  updateDataModel: { surfaceId, path, value },
});

export const deleteSurface = (surfaceId: string): A2uiDeleteSurface => ({
  version: A2UI_VERSION,
  deleteSurface: { surfaceId },
});

/** The renderer's `action` for a reply, from the values the person set. */
export function actionFor(
  surfaceId: string,
  name: string,
  context: Record<string, unknown>,
  at: Date = new Date(),
): A2uiAction {
  return {
    version: A2UI_VERSION,
    action: { name, surfaceId, sourceComponentId: 'root', timestamp: at.toISOString(), context },
  };
}

export { readPointer, writePointer } from './surface-pointer';
