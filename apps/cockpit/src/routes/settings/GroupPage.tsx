/**
 * ------------------------------------------------------------------
 *  Title    |  A settings group
 *  Ref      |  ST1 §2, §4 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One group, drawn from the registry: its essentials
 *           |  first (at most five), then titled sections that start
 *           |  folded and stay open once opened, and advanced rows
 *           |  behind "Show advanced". Nothing shows a dot, a ribbon
 *           |  or a chain until something has changed.
 *  How      |  pageModel decides what is in view. Which sections are
 *           |  open, and whether advanced is on, is remembered per
 *           |  group in this browser (a per-viewer convenience). A
 *           |  link or a search that lands on a row opens its
 *           |  section and, if the row is advanced, advanced. A row
 *           |  that lives inside another row's panel opens that
 *           |  panel's section and pulses the panel. A folded
 *           |  section's panels load, and ask Core, only once it has
 *           |  been opened.
 * ------------------------------------------------------------------
 */

import { Button, Section } from '@nvx/aperture';
import { entriesIn, type SettingEntry, type SettingGroup } from '@nvx/contracts/settings-registry';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { isDesktop } from '../../lib/runtime';
import { gilt, type ProGilt, useProGilt } from '../../pro/gilt';
import { notify } from '../../state/notify';
import { usePrefs } from '../../state/prefs';
import { Icon } from '../../ui/Icon';
import { resetEntry } from './bind';
import { OpenSection, SectionSeen } from './context';
import { hasPro, homeOf, type PageItem, pageModel, sectionOf, sectionSummary } from './model';
import { ReadingPreview } from './Previews';
import { PanelHost } from './panels';
import { type RowFlags, SettingRow } from './SettingRow';
import { TwoColumns } from './TwoColumns';

const UI_KEY = 'nvx.ancile.settings-ui';

interface UiState {
  open: Record<string, string[]>;
  advanced: Record<string, boolean>;
}

function loadUi(): UiState {
  try {
    const raw = JSON.parse(localStorage.getItem(UI_KEY) ?? 'null') as Partial<UiState> | null;
    return { open: raw?.open ?? {}, advanced: raw?.advanced ?? {} };
  } catch {
    return { open: {}, advanced: {} };
  }
}

function saveUi(s: UiState): void {
  try {
    localStorage.setItem(UI_KEY, JSON.stringify(s));
  } catch {
    // Private mode: it lasts for this tab only.
  }
}

/** Which sections are open and whether advanced is on, per group, remembered in this browser. */
function useUi(group: string) {
  const [ui, setUi] = useState(loadUi);
  const update = useCallback((fn: (s: UiState) => UiState) => {
    setUi((s) => {
      const next = fn(s);
      saveUi(next);
      return next;
    });
  }, []);
  const open = ui.open[group] ?? [];
  // Stable, so an effect that opens a section or turns advanced on runs once, not on every render.
  const toggle = useCallback(
    (name: string) =>
      update((s) => {
        const was = s.open[group] ?? [];
        return {
          ...s,
          open: { ...s.open, [group]: was.includes(name) ? was.filter((x) => x !== name) : [...was, name] },
        };
      }),
    [update, group],
  );
  const openSection = useCallback(
    (name: string) =>
      update((s) => {
        const was = s.open[group] ?? [];
        return was.includes(name) ? s : { ...s, open: { ...s.open, [group]: [...was, name] } };
      }),
    [update, group],
  );
  const setAdvanced = useCallback(
    (on: boolean) =>
      update((s) => (s.advanced[group] === on ? s : { ...s, advanced: { ...s.advanced, [group]: on } })),
    [update, group],
  );
  return { open, advanced: ui.advanced[group] === true, toggle, openSection, setAdvanced };
}

export interface Target {
  /** The row a link or a search named. */
  rowId?: string;
  /** The section a link named. */
  section?: string;
  /** Changes with each arrival, so the same row can be pulsed again. */
  token: number;
}

/** The ids of the rows in `rows` that differ from their default, as one string so a selector can compare it. */
function useChangedIds(rows: SettingEntry[]): Set<string> {
  const joined = usePrefs((s) =>
    rows
      .filter((r) => r.pref && JSON.stringify(readFrom(s.prefs, r.pref)) !== JSON.stringify(r.default))
      .map((r) => r.id)
      .join(','),
  );
  return useMemo(() => new Set(joined ? joined.split(',') : []), [joined]);
}

const readFrom = (prefs: unknown, path: string): unknown => {
  let at: unknown = prefs;
  for (const part of path.split('.')) {
    if (at === null || typeof at !== 'object') return undefined;
    at = (at as Record<string, unknown>)[part];
  }
  return at;
};

/**
 * SE3: the button of a section that holds Pro options. In a Pro build where Pro is not on here, a thin gilt
 * outline and the seal show what Pro adds; with Pro on, the button fills gold with dark ink. Subtle keeps only
 * the seal; Off, and every Free build, draw nothing. The seal means colour is never the only signal.
 */
function foldGilt(pro: ProGilt | null): { cls: string; seal: boolean } {
  if (!pro) return { cls: '', seal: false };
  return {
    cls: gilt(pro.full, 'pro-gilt-fill') || gilt(pro.teaser && pro.style === 'on', 'pro-gilt-outline'),
    seal: pro.marks || pro.teaser,
  };
}

export function Fold({
  name,
  summary,
  open,
  onToggle,
  pro,
  children,
}: {
  name: string;
  summary: string;
  open: boolean;
  onToggle: () => void;
  /** The Pro gilt for a section that holds Pro options; null for one that does not. */
  pro: ProGilt | null;
  children: React.ReactNode;
}) {
  const g = foldGilt(pro);
  // Panels and held values load once the section has been opened, and stay loaded when it is folded again.
  const [seen, setSeen] = useState(open);
  useEffect(() => {
    if (open) setSeen(true);
  }, [open]);
  return (
    <Section
      className="st-section"
      title={name}
      level={3}
      collapsible
      flush
      open={open}
      onToggle={onToggle}
      // Cut to one line when the row is narrow: the whole summary is in its title.
      summary={summary}
      toggleClassName={`st-fold${g.cls}`}
      titleEnd={
        g.seal ? (
          <Icon
            name="seal"
            size={13}
            className={`st-fold__pro${gilt(!g.cls.includes('fill'), 'pro-gilt-mark')}`}
            label="Has Pro options"
          />
        ) : null
      }
      aria-label={name}
      data-section={name}
    >
      <SectionSeen.Provider value={seen || open}>{children}</SectionSeen.Provider>
    </Section>
  );
}

export function GroupPage({
  group,
  flags,
  target,
}: {
  group: SettingGroup;
  flags: Pick<RowFlags, 'away' | 'privateOpen'>;
  target: Target | null;
}) {
  const ui = useUi(group.id);
  const [arriveId, setArriveId] = useState<string | null>(null);
  const desktop = isDesktop();
  const pro = useProGilt();
  // SK1 (ST2): Essentials hides everything but each group's essentials; a link or search that lands on a
  // row beyond them shows the rest for this visit (`peek`), without changing the setting.
  const settingsLevel = usePrefs((s) => s.prefs.layout.settingsLevel);
  const [peek, setPeek] = useState(false);
  const essentialsOnly = settingsLevel === 'essentials' && !peek;
  const model = useMemo(
    () => pageModel(group.id, ui.advanced, desktop, pro.build, essentialsOnly),
    [group.id, ui.advanced, desktop, pro.build, essentialsOnly],
  );
  const all = useMemo(() => entriesIn(group.id), [group.id]);
  const changedIds = useChangedIds(all);

  // A link or a search landed on a row or a section: open it, then pulse the row once.
  const { openSection, setAdvanced } = ui;
  useEffect(() => {
    if (!target) return;
    const row = target.rowId ? all.find((e) => e.id === target.rowId) : undefined;
    if (row) {
      // A row inside a panel opens the panel's section, and the panel pulses.
      const home = homeOf(row);
      if (home.level !== 'essential') setPeek(true);
      if (row.level === 'advanced' || home.level === 'advanced') setAdvanced(true);
      if (row.level !== 'essential' || (home.control.kind === 'panel' && home.control.glance))
        openSection(sectionOf(row));
      setArriveId(row.id);
      const t = setTimeout(() => setArriveId(null), 2200);
      return () => clearTimeout(t);
    }
    if (target.section) {
      setPeek(true);
      openSection(target.section);
    }
  }, [target, all, openSection, setAdvanced]);

  // A summary in the essentials opens the section that holds its panel, and brings it into view.
  const showSection = useCallback(
    (name: string) => {
      openSection(name);
      requestAnimationFrame(() =>
        [...document.querySelectorAll('[data-section]')]
          .find((el) => el.getAttribute('data-section') === name)
          ?.scrollIntoView?.({ block: 'start', behavior: 'smooth' }),
      );
    },
    [openSection],
  );

  const resetGroup = () => {
    const before = usePrefs.getState().prefs;
    for (const e of all) if (e.pref && e.control.kind !== 'custom') resetEntry(e);
    // One notice for the lot: Undo puts back everything it changed.
    notify({
      level: 'info',
      title: `${group.label} put back`,
      undo: () => usePrefs.getState().replace(before, { via: 'undo' }),
    });
  };

  const rowsFor = (items: PageItem[], glance = false, card = false) =>
    items.map((it) =>
      it.body ? (
        <div key={`${it.entry.id}:body`} className="st-body-panel" data-body-of={it.entry.id}>
          {it.entry.control.kind === 'panel' ? <PanelHost id={it.entry.control.id} /> : null}
        </div>
      ) : (
        <SettingRow
          key={it.entry.id}
          entry={it.entry}
          away={flags.away}
          privateOpen={flags.privateOpen}
          arrive={arriveId === it.entry.id || it.covers.some((c) => c.id === arriveId)}
          glance={glance && it.entry.control.kind === 'panel' && it.entry.control.glance === true}
          card={card}
        />
      ),
    );

  const groupHasAdvanced = model.hiddenAdvanced > 0 || ui.advanced;
  const resettable = changedIds.size > 0;

  return (
    <div className="st-page" data-group={group.id}>
      <OpenSection.Provider value={showSection}>
        <header className="st-head">
          <div>
            <h2 className="st-head__title" data-display>
              {group.label}
            </h2>
            <p className="st-head__lede">{group.lede}</p>
          </div>
          {resettable ? (
            <Button type="button" variant="quiet" size="sm" onClick={resetGroup}>
              Put back the defaults
            </Button>
          ) : null}
        </header>
        {/* Every essential row is a section of its own, then the folded sections, all one stack (two columns when wide). */}
        <TwoColumns>
          {[
            ...rowsFor(model.essentials, true, true),
            ...model.sections.map((s) => {
              const open = ui.open.includes(s.name) || (target?.section === s.name && !!target);
              const n = s.rows.filter((r) => changedIds.has(r.id)).length;
              return (
                <Fold
                  key={s.name}
                  name={s.name}
                  summary={sectionSummary(
                    s.items.map((i) => i.entry),
                    n,
                  )}
                  open={open}
                  onToggle={() => ui.toggle(s.name)}
                  pro={hasPro(s.rows) ? pro : null}
                >
                  {group.id === 'reading' && s.name === 'Answers' ? <ReadingPreview /> : null}
                  <div className="st-rows">{rowsFor(s.items)}</div>
                </Fold>
              );
            }),
          ]}
        </TwoColumns>
        {model.hiddenMore > 0 ? (
          <div className="st-adv">
            <Button type="button" variant="quiet" size="sm" onClick={() => setPeek(true)}>
              <Icon name="arrowDown" size={13} />
              Show {model.hiddenMore} more {model.hiddenMore === 1 ? 'setting' : 'settings'}
            </Button>
          </div>
        ) : null}
        {groupHasAdvanced ? (
          <div className="st-adv">
            <Button
              type="button"
              variant="quiet"
              size="sm"
              aria-pressed={ui.advanced}
              onClick={() => ui.setAdvanced(!ui.advanced)}
            >
              <Icon name={ui.advanced ? 'arrowUp' : 'arrowDown'} size={13} />
              {ui.advanced ? 'Hide advanced' : 'Show advanced'}
            </Button>
          </div>
        ) : null}
      </OpenSection.Provider>
    </div>
  );
}
