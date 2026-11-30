/**
 * ------------------------------------------------------------------
 *  Title    |  Import a model list
 *  Ref      |  roadmap GW2 · packages/contracts/src/gateways.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Paste or choose an OpenRouter-style JSON list of the
 *           |  models a gateway serves, see which entries are fine and
 *           |  which are not, and add the ones you pick.
 *  How      |  POST /models/import-list checks (and, with the ids,
 *           |  adds). ModelListReportView draws a report and is pure,
 *           |  so the gallery shows every state. Prices from a list are
 *           |  said to be from your list; they are not used for
 *           |  spending limits until checked (POST /models/prices/check).
 *  Note     |  Loaded on demand from the Your server tab, so it is not
 *           |  in the entry bundle. TODO(phase-3): use the one file
 *           |  picker and drop zone (FP1) when it lands.
 * ------------------------------------------------------------------
 */

import { Button, buttonClass, Dialog, IconButton, TextArea } from '@nvx/aperture';
import {
  addable,
  type CheckPricesResult,
  type ImportModelListResult,
  type ModelListEntryReport,
  type ModelListReport,
  PRICE_ORIGIN_WORDS,
  type SendsPrompts,
} from '@nvx/contracts';
import { useState } from 'react';
import { useLayer } from '../keys/dispatch';
import { api } from '../lib/api';
import { keys } from '../lib/data';
import { queryClient } from '../lib/query';
import { notify } from '../state/notify';
import { Icon } from '../ui/Icon';
import { errorText } from './errors';

const STATUS_WORDS: Record<ModelListEntryReport['status'], string> = {
  ready: 'Ready',
  missing_price: 'No price',
  error: 'Fix this',
  duplicate: 'Repeated',
  added_already: 'Already added',
};

const money = (n: number) =>
  `$${n < 1 ? String(Math.round(n * 1000) / 1000) : (Math.round(n * 100) / 100).toFixed(n % 1 ? 2 : 0)}`;

/** One report: a banner when the file itself is wrong, else a row per entry with its own problems. */
export function ModelListReportView({
  report,
  selected,
  onToggle,
}: {
  report: ModelListReport;
  selected: ReadonlySet<string>;
  onToggle: (id: string) => void;
}) {
  if (report.fatal) {
    const at = report.fatal.line
      ? `Line ${report.fatal.line}${report.fatal.column ? `, column ${report.fatal.column}` : ''}. `
      : '';
    return (
      <div className="import-list__fatal" role="alert">
        <strong>{report.fatal.title}</strong>
        <span>
          {at}
          {report.fatal.hint}
        </span>
      </div>
    );
  }
  const c = report.counts;
  return (
    <div className="import-list__report">
      <p className="mute import-list__counts" data-num>
        {c.ready} ready · {c.missing_price} without a price · {c.error + c.duplicate} to fix
        {c.added_already ? ` · ${c.added_already} already added` : ''}
      </p>
      <ul className="import-list__rows">
        {report.entries.map((e) => {
          const can = addable(e.status);
          const key = `${e.index}-${e.id ?? ''}`;
          return (
            <li key={key} className="import-list__row" data-status={e.status}>
              <input
                type="checkbox"
                aria-label={`Add ${e.id ?? `entry ${e.index}`}`}
                disabled={!can}
                checked={can && !!e.id && selected.has(e.id)}
                onChange={() => e.id && onToggle(e.id)}
              />
              <span className="import-list__info">
                <span className="import-list__name">
                  {e.name && e.name !== e.id ? e.name : (e.id ?? `Entry ${e.index}`)}
                </span>
                <span className="mute import-list__meta">
                  <code>{e.id ?? '(no id)'}</code>
                  {e.price ? (
                    <>
                      {' · '}
                      <span data-num>
                        {money(e.price.input_per_mtok)} in · {money(e.price.output_per_mtok)} out per M
                      </span>{' '}
                      <span className="tag" data-tone="mute">
                        {PRICE_ORIGIN_WORDS.your_list}
                      </span>
                    </>
                  ) : e.status === 'missing_price' ? (
                    ' · cost shows as unknown'
                  ) : null}
                  {e.context_window ? ` · ${e.context_window.toLocaleString('en-GB')} tokens` : ''}
                </span>
                {e.problems.map((p) => (
                  <span key={p} className="import-list__problem">
                    {p}
                  </span>
                ))}
              </span>
              <span className="import-list__status" data-status={e.status}>
                {STATUS_WORDS[e.status]}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export interface ImportTarget {
  base_url: string;
  api_key?: string | undefined;
  sends_prompts: SendsPrompts;
}

export default function ImportModelList({
  open,
  onOpenChange,
  target,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  target: ImportTarget;
}) {
  useLayer(open);
  const [text, setText] = useState('');
  const [report, setReport] = useState<ModelListReport | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<'check' | 'add' | 'prices' | null>(null);
  const [added, setAdded] = useState<string[]>([]);
  const [checked, setChecked] = useState<CheckPricesResult | null>(null);

  const body = (extra: object = {}) => ({
    base_url: target.base_url,
    sends_prompts: target.sends_prompts,
    ...(target.api_key && { api_key: target.api_key }),
    text,
    ...extra,
  });

  const check = async () => {
    setBusy('check');
    try {
      const r = await api.post<ImportModelListResult>('/models/import-list', body());
      setReport(r.report);
      setAdded([]);
      setChecked(null);
      setSelected(
        new Set(r.report.entries.filter((e) => addable(e.status) && e.id).map((e) => e.id as string)),
      );
    } catch (e) {
      notify({ level: 'error', ...errorText(e, 'Checking the list') });
    } finally {
      setBusy(null);
    }
  };

  const add = async () => {
    setBusy('add');
    try {
      const r = await api.post<ImportModelListResult>('/models/import-list', body({ add: [...selected] }));
      setReport(r.report);
      setAdded(r.added);
      setSelected(new Set());
      void queryClient.invalidateQueries({ queryKey: keys.models });
    } catch (e) {
      notify({ level: 'error', ...errorText(e, 'Adding the models') });
    } finally {
      setBusy(null);
    }
  };

  const checkPrices = async () => {
    setBusy('prices');
    try {
      setChecked(await api.post<CheckPricesResult>('/models/prices/check', { ids: added }));
      void queryClient.invalidateQueries({ queryKey: keys.models });
    } catch (e) {
      notify({ level: 'error', ...errorText(e, 'Checking the prices') });
    } finally {
      setBusy(null);
    }
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setText(await f.text());
    setReport(null);
  };

  const confirmed = checked?.results.filter((x) => x.outcome === 'confirmed').length ?? 0;
  const changed = checked?.results.filter((x) => x.outcome === 'changed').length ?? 0;
  const unknown = checked?.results.filter((x) => x.outcome === 'not_found').length ?? 0;

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content className="import-list" aria-describedby="import-list-desc">
          <header className="ap-dialog__head">
            <Dialog.Title>Import a model list</Dialog.Title>
            <Dialog.Close asChild>
              <IconButton type="button" label="Close" tip={false}>
                <Icon name="close" size={14} />
              </IconButton>
            </Dialog.Close>
          </header>
          <p id="import-list-desc" className="ap-dialog__lede">
            Paste the JSON a gateway publishes for its models, in the OpenRouter shape. Prices in it show as
            from your list, and are not used for spending limits until you check them.
          </p>
          <label className="field">
            <span>The list</span>
            <TextArea
              className="import-list__text"
              value={text}
              spellCheck={false}
              rows={6}
              onChange={(e) => {
                setText(e.target.value);
                setReport(null);
              }}
              placeholder='{ "data": [ { "id": "acme/model", "pricing": { "prompt": "0.000001", "completion": "0.000002" } } ] }'
            />
          </label>
          <div className="add-model__actions">
            <label className={buttonClass({ size: 'sm' }, 'import-list__file')}>
              <Icon name="file" size={13} />
              Choose a file
              <input
                type="file"
                accept=".json,application/json"
                onChange={(e) => void onFile(e.target.files?.[0])}
              />
            </label>
            <Button
              type="button"
              size="sm"
              disabled={!text.trim() || busy !== null}
              onClick={() => void check()}
            >
              {busy === 'check' ? 'Checking…' : 'Check the list'}
            </Button>
          </div>
          {report ? (
            <ModelListReportView
              report={report}
              selected={selected}
              onToggle={(id) => setSelected((s) => toggle(s, id))}
            />
          ) : null}
          {added.length > 0 ? (
            <div className="import-list__done" role="status">
              <span>
                Added {added.length} {added.length === 1 ? 'model' : 'models'}. Their prices are from your
                list.
              </span>
              {checked ? (
                <span className="mute" data-num>
                  {confirmed} confirmed · {changed} corrected · {unknown} not published anywhere
                </span>
              ) : (
                <Button type="button" size="sm" disabled={busy !== null} onClick={() => void checkPrices()}>
                  {busy === 'prices' ? 'Checking…' : 'Check the prices'}
                </Button>
              )}
            </div>
          ) : null}
          {report && !report.fatal && added.length === 0 ? (
            <div className="add-model__actions">
              <Button
                type="button"
                variant="primary"
                size="sm"
                disabled={selected.size === 0 || busy !== null}
                onClick={() => void add()}
              >
                {busy === 'add'
                  ? 'Adding…'
                  : `Add ${selected.size} ${selected.size === 1 ? 'model' : 'models'}`}
              </Button>
            </div>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function toggle(s: Set<string>, id: string): Set<string> {
  const next = new Set(s);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}
