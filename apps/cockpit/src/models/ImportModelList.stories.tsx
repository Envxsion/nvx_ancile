/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: import a model list: the report
 *  Ref      |  LI1 · roadmap W4, GW2, PV5 · docs/testing.md
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Valid, errors per entry, duplicates, missing prices, bad JSON.
 *  How      |  A story over the pure view, so it needs no Core. The
 *           |  hard data brings long names and ids to measure.
 * ------------------------------------------------------------------
 */

import { type ModelListReport, parseModelList } from '@nvx/contracts/gateways';
import { defineStories, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { ModelListReportView } from './ImportModelList';

const noop = () => undefined;

/* ---- the import report ---------------------------------------------------- */

const pricing = (p: string, q: string) => ({ prompt: p, completion: q });

function report(c: StoryCtx, entries: unknown[], existing: string[] = []): ModelListReport {
  const id = (n: string) => (c.hard ? `${c.str.slug}/${n}` : `acme/${n}`);
  const mapped = entries.map((e) =>
    typeof e === 'function' ? (e as (i: (n: string) => string) => unknown)(id) : e,
  );
  return parseModelList(JSON.stringify({ data: mapped }), new Set(existing.map(id)));
}

function view(r: ModelListReport, selected: string[] = []) {
  return (
    <div style={{ padding: 8, maxWidth: 640 }}>
      <ModelListReportView report={r} selected={new Set(selected)} onToggle={noop} />
    </div>
  );
}

export default defineStories({
  id: 'models.import-list',
  title: 'Import a model list: the report',
  minTile: [360, 760],
  maturity: 'draft',
  meta: { layer: 2, intent: 'write', attention: 'medium' },
  states: {
    loading: na('The report is drawn once the check has answered; the button says Checking meanwhile.'),
    empty: (c) => view(parseModelList(JSON.stringify({ data: [] }))),
    error: (c) =>
      view(
        parseModelList(
          c.hard
            ? `{ "data": [ ${c.str.unbroken} `
            : '{\n  "data": [\n    { "id": "a" }\n    { "id": "b" }\n  ]\n}',
        ),
      ),
    partial: (c) =>
      view(
        report(c, [
          (i: (n: string) => string) => ({
            id: i('one'),
            name: c.hard ? c.str.model : 'One',
            pricing: pricing('0.000003', '0.000015'),
          }),
          (i: (n: string) => string) => ({ id: i('two') }),
          (i: (n: string) => string) => ({ id: i('three'), pricing: pricing('cheap', '0.000002') }),
        ]),
        [`${c.hard ? c.str.slug : 'acme'}/one`, `${c.hard ? c.str.slug : 'acme'}/two`],
      ),
    cancelled: na('Closing the dialog drops the report; nothing is kept half-done.'),
    offline: na(
      'Checking asks Core; offline, the button fails with Core’s own error toast, not in the report.',
    ),
    private: na('A list says where models are; the notebook’s privacy is set on the server you point it at.'),
    noKey: na('A list is checked in Core and needs no key; prices are checked later with the gateway’s.'),
    overBudget: na('Importing a list costs nothing.'),
    modelUnavailable: na('The report is about a file, not about a model being up.'),

    valid: (c) =>
      view(
        report(c, [
          (i: (n: string) => string) => ({
            id: i('one'),
            name: 'One',
            pricing: pricing('0.000001', '0.000002'),
            context_length: 128000,
          }),
          (i: (n: string) => string) => ({
            id: i('two'),
            name: 'Two',
            pricing: pricing('0.0000004', '0.0000016'),
            context_length: 32000,
          }),
        ]),
        [`${c.hard ? c.str.slug : 'acme'}/one`, `${c.hard ? c.str.slug : 'acme'}/two`],
      ),
    errorsPerEntry: (c) =>
      view(
        report(c, [
          (i: (n: string) => string) => ({ id: i('good'), pricing: pricing('0.000001', '0.000002') }),
          { id: 'has a space', pricing: pricing('0.000001', '0.000002') },
          (i: (n: string) => string) => ({ id: i('bad-price'), pricing: pricing('cheap', '-3') }),
          (i: (n: string) => string) => ({ id: i('bad-context'), context_length: -4 }),
          { name: 'No id' },
        ]),
      ),
    duplicates: (c) =>
      view(
        report(c, [
          (i: (n: string) => string) => ({ id: i('one'), pricing: pricing('0.000001', '0.000002') }),
          (i: (n: string) => string) => ({ id: i('one'), pricing: pricing('0.000009', '0.000009') }),
        ]),
      ),
    missingPrices: (c) =>
      view(
        report(c, [
          (i: (n: string) => string) => ({ id: i('free-or-unknown') }),
          (i: (n: string) => string) => ({ id: i('also-unknown') }),
        ]),
      ),
    alreadyAdded: (c) =>
      view(
        report(
          c,
          [(i: (n: string) => string) => ({ id: i('one'), pricing: pricing('0.000001', '0.000002') })],
          ['one'],
        ),
      ),
    badJson: (c) => view(parseModelList(c.hard ? c.str.paragraph : '{"data": [ {"id": "a"} ,, ]}')),
  },
});
