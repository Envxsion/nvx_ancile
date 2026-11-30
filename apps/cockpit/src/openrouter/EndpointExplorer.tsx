/**
 * ------------------------------------------------------------------
 *  Title    |  Endpoint explorer
 *  Ref      |  docs/openrouter.md (Endpoint explorer)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Every provider that serves one OpenRouter model, in
 *           |  plain columns, with what each limit costs you in words.
 *  How      |  Reads GET /openrouter/endpoints. Core keeps the list for
 *           |  a while and answers from its saved copy when offline;
 *           |  the table then says when it was read.
 * ------------------------------------------------------------------
 */

import { Button, Table, Tbody, Td, Th, Thead, Tr } from '@nvx/aperture';
import type { EndpointsReport, OrEndpoint } from '@nvx/contracts';
import { useUi } from '../state/ui';
import { ErrorState } from '../ui/ErrorState';
import { Skeleton } from '../ui/primitives';
import { errorBody, tokensText, usd, useEndpoints } from './api';

export const EXPLAINER = 'openrouter-quality';

export function openExplainer() {
  useUi.getState().setHelp(true, EXPLAINER);
}

function precisionText(e: OrEndpoint): string {
  if (e.precision === 'unknown') return 'Unknown';
  const p = e.precision.toUpperCase();
  if (e.original_precision === true) return `${p}, original`;
  if (e.original_precision === false) return `${p}, reduced`;
  return p;
}

export function EndpointTable({ report }: { report: EndpointsReport }) {
  if (!report.endpoints.length)
    return (
      <p className="or-note">
        {report.model === 'openrouter/auto'
          ? 'Auto picks a model for each request, so it has no providers of its own. Which model and provider answered is shown on each answer.'
          : 'OpenRouter lists no providers for this model right now.'}
      </p>
    );
  return (
    <div className="or-table-wrap">
      <Table label="Provider endpoints" className="or-table">
        <Thead>
          <Tr>
            <Th>Provider</Th>
            <Th>Precision</Th>
            <Th>Context</Th>
            <Th>Max output</Th>
            <Th>Tools</Th>
            <Th>Input</Th>
            <Th>Output</Th>
            <Th>Cache read</Th>
            <Th>Uptime</Th>
          </Tr>
        </Thead>
        <Tbody>
          {report.endpoints.map((e) => (
            <EndpointRow key={`${e.provider}-${e.tag ?? ''}`} e={e} />
          ))}
        </Tbody>
      </Table>
      <p className="or-note or-note--small">
        Prices are US dollars per million tokens.{' '}
        {report.original_precision ? (
          <>
            The lab released it at {report.original_precision.precision.toUpperCase()} (
            <a href={report.original_precision.source} target="_blank" rel="noreferrer">
              source
            </a>
            ).
          </>
        ) : (
          'The lab’s own precision is not recorded, so “original” is not shown.'
        )}{' '}
        {report.offline
          ? `Offline: this list was read ${new Date(report.fetched_at).toLocaleString('en-GB')}.`
          : null}
      </p>
    </div>
  );
}

function EndpointRow({ e }: { e: OrEndpoint }) {
  return (
    <>
      <Tr data-warn={e.warnings.length ? '' : undefined}>
        <Th row>{e.provider}</Th>
        <Td>{precisionText(e)}</Td>
        <Td>
          {tokensText(e.context)}
          {e.context_pct !== null && e.context_pct < 100 ? (
            <span className="or-dim"> ({Math.round(e.context_pct)}%)</span>
          ) : null}
        </Td>
        <Td>{tokensText(e.max_output)}</Td>
        <Td>{e.tools ? 'Yes' : 'No'}</Td>
        <Td>{usd(e.price.input)}</Td>
        <Td>{usd(e.price.output)}</Td>
        <Td>{e.price.cache_read === null ? 'None' : usd(e.price.cache_read)}</Td>
        <Td>{e.uptime === null ? 'Unknown' : `${Math.round(e.uptime)}%`}</Td>
      </Tr>
      {e.warnings.length ? (
        <Tr className="or-table__warn">
          <Td colSpan={9}>
            <ul>
              {e.warnings
                .filter((w) => w.code !== 'unknown_precision')
                .map((w) => (
                  <li key={w.code}>{w.text}</li>
                ))}
            </ul>
          </Td>
        </Tr>
      ) : null}
    </>
  );
}

export function EndpointExplorer({ model }: { model: string }) {
  const q = useEndpoints(model);
  return (
    <section className="or-section" aria-label="Providers for this model">
      <p className="or-note">
        The same model is served by several providers. They differ in how much they can read, how long they
        can answer and whether they can use tools.{' '}
        <Button type="button" variant="link" onClick={openExplainer}>
          Why the same model can feel worse
        </Button>
      </p>
      {q.isPending ? <Skeleton lines={4} label="Reading providers" /> : null}
      {q.error ? <ErrorState error={errorBody(q.error)} onRetry={() => q.refetch()} retry="always" /> : null}
      {q.data ? <EndpointTable report={q.data} /> : null}
    </section>
  );
}
