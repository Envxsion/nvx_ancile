/**
 * ------------------------------------------------------------------
 *  Title    |  Routes and prices
 *  Ref      |  roadmap PV5 · packages/contracts/src/gateways.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every way to reach one model, side by side: direct,
 *           |  through OpenRouter, through Hopscotch. Each route shows
 *           |  its price per million tokens in and out (with the
 *           |  gateway's fee on top), where that price came from, and
 *           |  whether the gateway lists the name now. The cheapest
 *           |  working route is marked; you can pin another.
 *  How      |  GET /models/routes; POST /models/routes/pin. The table
 *           |  is drawn by RouteTableView, which is pure, so the
 *           |  gallery shows each state. Loaded on demand from
 *           |  Settings → Models.
 *  Note     |  Quiet by default: closed until opened. A fee that the
 *           |  gateway has not confirmed is said to be unconfirmed.
 * ------------------------------------------------------------------
 */

import { Button, Table, Tbody, Td, Th, Thead, Tooltip, Tr } from '@nvx/aperture';
import {
  type ModelRoute,
  type PerMtok,
  PRICE_ORIGIN_WORDS,
  type RoutedModel,
  type RouteTable,
} from '@nvx/contracts';
import { useMutation, useQuery } from '@tanstack/react-query';
import { api } from '../lib/api';
import { queryClient } from '../lib/query';
import { notify } from '../state/notify';
import { Icon } from '../ui/Icon';
import { LoadFailed } from '../ui/LoadFailed';
import { EmptyState, Skeleton } from '../ui/primitives';
import { errorText } from './errors';

const ROUTES_KEY = ['models', 'routes'] as const;

const money = (n: number) => {
  const r = n < 1 ? Math.round(n * 1000) / 1000 : Math.round(n * 100) / 100;
  return `$${n < 1 ? String(r) : r.toFixed(r % 1 ? 2 : 0)}`;
};

const priceWords = (p: PerMtok | null) =>
  p ? `${money(p.input_per_mtok)} in · ${money(p.output_per_mtok)} out` : 'No price';

const CHECK_WORDS: Record<ModelRoute['check'], string> = {
  live: 'Listed now',
  missing: 'Not listed now',
  unchecked: 'Not checked',
};

function feeWords(r: ModelRoute): string | null {
  // SB14: a gateway's fee is charged when credit is bought, so it sits on the gateway line, not on a route.
  if (!r.gateway || !r.fee_pct) return null;
  return `${r.fee_pct}% fee`;
}

type GatewayRow = RouteTable['gateways'][number];

function feeLine(g: GatewayRow): string {
  if (g.fee_basis === 'credits' && g.fee_pct) return `${g.fee_pct}% when you buy credits.`;
  return g.fee_pct === 0 ? 'no fee today.' : `${g.fee_pct}% fee.`;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function checkedOn(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return y && m && d ? `${d} ${MONTHS[m - 1]} ${y}` : iso;
}

/** The rest of a gateway's fee terms, behind a help mark (QU1: off the page until asked for). */
function FeeHelp({ name, text }: { name: string; text: string }) {
  return (
    <Tooltip.Provider delayDuration={200}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>
          <button type="button" className="st-help route-prices__help" aria-label={`About the ${name} fee`}>
            <Icon name="question" size={13} />
          </button>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content side="top" sideOffset={6} collisionPadding={12}>
            {text}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}

function RouteRow({
  route,
  chosen,
  pinned,
  onPin,
  busy,
}: {
  route: ModelRoute;
  chosen: boolean;
  pinned: boolean;
  onPin: () => void;
  busy: boolean;
}) {
  const fee = feeWords(route);
  return (
    <Tr data-chosen={chosen || undefined} data-failing={route.failing || undefined} data-check={route.check}>
      <Td>
        <span className="route-prices__via">{route.via_name}</span>
        <code className="route-prices__slug">{route.slug}</code>
      </Td>
      <Td num>
        {priceWords(route.effective)}
        <span className="mute route-prices__per"> per M{fee ? ` · ${fee}` : ''}</span>
      </Td>
      <Td>
        <span
          className="tag"
          data-tone={route.origin === 'your_list' || route.origin === 'none' ? 'warn' : 'mute'}
        >
          {PRICE_ORIGIN_WORDS[route.origin]}
        </span>
      </Td>
      <Td className="mute">
        {route.failing ? 'Failing now' : !route.ready ? 'Needs a key' : CHECK_WORDS[route.check]}
      </Td>
      <Td className="route-prices__act">
        {chosen ? <span className="route-prices__chosen">{pinned ? 'Pinned' : 'Cheapest'}</span> : null}
        {!pinned && route.ready && route.check !== 'missing' ? (
          <Button type="button" size="sm" disabled={busy} onClick={onPin}>
            Use this route
          </Button>
        ) : null}
      </Td>
    </Tr>
  );
}

function ModelRoutes({
  model,
  onPin,
  busy,
}: {
  model: RoutedModel;
  onPin: (canonical: string, id: string | null) => void;
  busy: boolean;
}) {
  return (
    <section className="route-prices__model" aria-label={model.name}>
      <header>
        <h4>{model.name}</h4>
        <code className="mute">{model.canonical}</code>
        {model.pinned ? (
          <Button type="button" size="sm" disabled={busy} onClick={() => onPin(model.canonical, null)}>
            Let NVX Ancile choose
          </Button>
        ) : null}
      </header>
      <Table label="Route prices" className="route-prices__table">
        <Thead>
          <Tr>
            <Th>Route</Th>
            <Th>Price per million tokens</Th>
            <Th>Source</Th>
            <Th>Now</Th>
            <Th>
              <span className="sr-only">Actions</span>
            </Th>
          </Tr>
        </Thead>
        <Tbody>
          {model.routes.map((r) => (
            <RouteRow
              key={r.model_id}
              route={r}
              chosen={r.model_id === model.chosen}
              pinned={r.model_id === model.pinned}
              busy={busy}
              onPin={() => onPin(model.canonical, r.model_id)}
            />
          ))}
        </Tbody>
      </Table>
    </section>
  );
}

/** The table, from data. Pure, so the gallery draws every state. */
export function RouteTableView({
  table,
  onPin,
  busy = false,
}: {
  table: RouteTable;
  onPin: (canonical: string, id: string | null) => void;
  busy?: boolean;
}) {
  const many = table.models.filter((m) => m.routes.length > 1);
  return (
    <div className="route-prices">
      {table.gateways.length > 0 ? (
        <ul className="route-prices__gateways mute">
          {table.gateways.map((g) => (
            <li key={g.id}>
              <span className="route-prices__fee">
                <strong>{g.name}</strong>: {feeLine(g)}
                {g.fee_checked ? ` Checked ${checkedOn(g.fee_checked)}.` : ''}
              </span>
              {g.fee_help ? <FeeHelp name={g.name} text={g.fee_help} /> : null}
              {!g.has_key ? ' Add its key to check names live.' : ''}
            </li>
          ))}
        </ul>
      ) : null}
      {many.length === 0 ? (
        <p className="mute route-prices__note">
          No model can be reached more than one way yet. Add a gateway key, or the same model through a second
          gateway, to compare.
        </p>
      ) : null}
      {table.models.map((m) => (
        <ModelRoutes key={m.canonical} model={m} onPin={onPin} busy={busy} />
      ))}
    </div>
  );
}

export default function RoutePrices() {
  const q = useQuery({
    queryKey: ROUTES_KEY,
    queryFn: () => api.get<RouteTable>('/models/routes'),
    staleTime: 60_000,
  });
  const pin = useMutation({
    mutationFn: (v: { canonical: string; model_id: string | null }) =>
      api.post<{ canonical: string; pinned: string | null }>('/models/routes/pin', v),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ROUTES_KEY }),
    onError: (e) => notify({ level: 'error', ...errorText(e, 'Pinning the route') }),
  });
  if (q.isPending) return <Skeleton lines={4} label="Reading the routes" />;
  if (q.isError && !q.data)
    return <LoadFailed error={q.error} what="The routes" onRetry={() => void q.refetch()} compact />;
  const table = q.data;
  if (!table || table.models.length === 0)
    return (
      <EmptyState
        icon="globe"
        title="No routes to compare yet"
        body="Add a model, then it shows here with every way to reach it and what each costs."
      />
    );
  return (
    <RouteTableView
      table={table}
      busy={pin.isPending}
      onPin={(canonical, model_id) => pin.mutate({ canonical, model_id })}
    />
  );
}
