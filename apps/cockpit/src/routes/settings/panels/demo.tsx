/**
 * ------------------------------------------------------------------
 *  Title    |  Sample screens for Settings panels
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  In demo mode (the sample workspace, no Core) the panels
 *           |  that read Core show a sample of what they will do. They
 *           |  never pretend to do it: every control says so, and
 *           |  sample data never passes for yours.
 *  How      |  Moved here from the Admin sections (ST1b) unchanged.
 *           |  DemoOr picks the sample or the real panel.
 * ------------------------------------------------------------------
 */

import { Button, Input, List, ListRow, Table, Tbody, Td, Th, Thead, Tr } from '@nvx/aperture';
import { useState } from 'react';
import { ConfirmationChain } from '../../../compute/ConfirmationChain';
import * as demo from '../../../fixtures/demo';
import { usd } from '../../../lib/format';
import { useUi } from '../../../state/ui';
import { Icon } from '../../../ui/Icon';
import { EmptyState, StatusDot } from '../../../ui/primitives';

/** Sample screens show what a control will do; they never pretend to do it. */
const SAMPLE = 'Sample data: start NVX Ancile to use this';

export function DemoHealth() {
  return (
    <>
      <div className="admin__bar">
        <p className="mute">
          Checked every 15 seconds. A service that fails three checks restarts itself when a restart adapter
          is set.
        </p>
        <Button type="button" variant="primary" size="sm" title={SAMPLE} disabled>
          <Icon name="pulse" size={14} />
          Run diagnostics
        </Button>
      </div>
      <List label="Services" bare>
        {demo.health.map((h) => (
          <ListRow
            key={h.service}
            data-status={h.status}
            lead={<StatusDot status={h.status} label={h.status} />}
            title={h.service}
            meta={h.detail}
            trail={
              <>
                <span data-num>{h.latencyMs === null ? 'n/a' : `${h.latencyMs} ms`}</span>
                {h.status !== 'ok' ? (
                  <Button type="button" size="sm" title={SAMPLE} disabled>
                    Restart
                  </Button>
                ) : null}
              </>
            }
          />
        ))}
      </List>
    </>
  );
}

export function DemoCompute() {
  const total = demo.nodes.reduce((sum, n) => sum + n.rate * n.hours + n.storage, 0);
  return (
    <>
      <div className="stat-line">
        <span>
          <span className="stat-line__value" data-num>
            {usd(total)}
          </span>
          <span className="mute">spent this month</span>
        </span>
        <span>
          <span className="stat-line__value" data-num>
            {usd(total * 2.1)}
          </span>
          <span className="mute">projected by the 31st</span>
        </span>
        <span>
          <span className="stat-line__value" data-num>
            $150.00
          </span>
          <span className="mute">monthly cap</span>
        </span>
      </div>
      <List label="Nodes" bare>
        {demo.nodes.map((n) => (
          <ListRow
            key={n.id}
            data-status={n.state}
            lead={<StatusDot status={n.state === 'running' ? 'ok' : 'idle'} label={n.state} />}
            title={n.name}
            meta={`${n.gpu} · ${n.model}`}
            trail={
              <>
                <span data-num>
                  {usd(n.rate)}/h · {n.hours} h · {usd(n.storage)} storage
                </span>
                <Button type="button" size="sm" title={SAMPLE} disabled>
                  {n.state === 'running' ? 'Stop' : 'Start'}
                </Button>
              </>
            }
          />
        ))}
      </List>
      <h3 className="admin__h">Recent actions</h3>
      <div className="chains">
        {demo.operations.map((o) => (
          <ConfirmationChain
            key={o.id}
            title={o.title}
            reached={o.reached}
            failed={o.failed}
            timeline={o.timeline}
            detail={o.detail}
            suggestion={o.suggestion}
          />
        ))}
      </div>
    </>
  );
}

export function DemoGrants() {
  return (
    <>
      <p className="mute admin__lede">
        What the AI may do without asking, and why. Revoking takes effect on its next action.
      </p>
      <Table label="Sample rows" className="table">
        <Thead>
          <Tr>
            <Th>Action</Th>
            <Th>Pattern</Th>
            <Th>Where</Th>
            <Th>Used</Th>
            <Th>Expires</Th>
            <Th>
              <span className="sr-only">Revoke</span>
            </Th>
          </Tr>
        </Thead>
        <Tbody>
          {demo.grants.map((g) => (
            <Tr key={g.id}>
              <Td num>{g.action}</Td>
              <Td num className="table__mono">
                {g.pattern}
              </Td>
              <Td>{g.scope}</Td>
              <Td>
                <span data-num>{g.uses}</span> <span className="mute">· {g.lastUsed}</span>
              </Td>
              <Td>{g.expires}</Td>
              <Td>
                <Button type="button" variant="link-danger" title={SAMPLE} disabled>
                  Revoke
                </Button>
              </Td>
            </Tr>
          ))}
        </Tbody>
      </Table>
    </>
  );
}

export function DemoMemory() {
  return (
    <>
      <p className="mute admin__lede">
        Plain markdown in git. Every change is a commit you can read and revert.
      </p>
      <List label="Memory files" bare>
        {demo.memoryFiles.map((f) => (
          <ListRow
            key={f.path}
            lead={<Icon name="memory" size={14} />}
            title={<span data-num>{f.path}</span>}
            meta={`${f.entries} entries`}
            trail={`${f.by} · ${f.updated}`}
          />
        ))}
      </List>
    </>
  );
}

const LEVELS = ['debug', 'info', 'warn', 'error'] as const;

export function DemoLogs() {
  const [levels, setLevels] = useState<ReadonlySet<string>>(() => new Set(['info', 'warn', 'error']));
  const [q, setQ] = useState('');
  const needle = q.trim().toLowerCase();
  const rows = demo.logs.filter(
    (l) =>
      levels.has(l.level) &&
      (!needle || `${l.trace} ${l.service}/${l.component} ${l.msg}`.toLowerCase().includes(needle)),
  );
  const flip = (l: string) =>
    setLevels((prev) => {
      const next = new Set(prev);
      if (!next.delete(l)) next.add(l);
      return next;
    });
  return (
    <>
      <div className="filters" role="group" aria-label="Filter logs">
        {LEVELS.map((l) => (
          <button
            key={l}
            type="button"
            className="filter"
            data-level={l}
            aria-pressed={levels.has(l)}
            onClick={() => flip(l)}
          >
            {l}
          </button>
        ))}
        <Input
          size="sm"
          placeholder="Trace id, component or text"
          aria-label="Search logs"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <Button type="button" size="sm" title={SAMPLE} disabled>
          Export
        </Button>
      </div>
      {rows.length === 0 ? <p className="mute admin__lede">No lines match these filters.</p> : null}
      <ol className="logs" data-scrollable>
        {rows.map((l) => (
          <li key={`${l.at}-${l.msg}`} className="log" data-level={l.level}>
            <time data-num>{l.at}</time>
            <span className="log__level">{l.level}</span>
            <span className="log__where" data-num>
              {l.service}/{l.component}
            </span>
            <span className="log__msg">{l.msg}</span>
            <span className="log__trace" data-num title={l.trace}>
              {l.trace.slice(0, 8)}
            </span>
          </li>
        ))}
      </ol>
    </>
  );
}

export function DemoDecisions() {
  const setApproval = useUi((s) => s.setApproval);
  return (
    <EmptyState
      icon="shield"
      title="Every permission decision, in order"
      body="Each automatic allow, saved permission, approval and refusal will be listed here with a link to the trace. One decision is waiting on you now."
      action={{ label: 'Review the waiting request', onClick: () => setApproval(true) }}
    />
  );
}
