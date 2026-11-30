/**
 * ------------------------------------------------------------------
 *  Title    |  How the model reads sources
 *  Ref      |  ROADMAP.md S1, S2 · packages/contracts/src/source-tools.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  One row in the sources panel to choose how this
 *           |  notebook's sources reach the model, and the warning
 *           |  that appears only when a source marked "Always
 *           |  include" did not fit.
 *  How      |  A plain select: Automatic (follows the model), Read up
 *           |  front, Let the model look, Both. The choice is saved
 *           |  on the notebook at once. The warning has no frame of
 *           |  its own and is absent when everything fitted. The
 *           |  parts that draw (ReadingControl, WarningLine) take
 *           |  plain props so the gallery can show every state.
 * ------------------------------------------------------------------
 */

import { Select } from '@nvx/aperture';
import { SOURCES_MODE_LABELS, SOURCES_MODES, type SourcesMode } from '@nvx/contracts';
import { useState } from 'react';
import { useNotebooks } from '../lib/data';
import { setSourcesMode, useAlwaysInclude } from '../lib/sourcesReading';
import { Icon } from '../ui/Icon';

export function ReadingControl({
  id,
  mode,
  busy,
  onChange,
}: {
  id: string;
  mode: SourcesMode | null;
  busy?: boolean;
  onChange: (mode: SourcesMode | null) => void;
}) {
  return (
    <div className="grounded-row" data-tour="sources-reading">
      <Icon name="search" size={14} />
      <div className="grounded-row__text">
        <label
          className="grounded-row__title"
          htmlFor={`reading-${id}`}
          title="Read up front finds the best passages before the model answers. Let the model look gives it tools to list, search and read your sources itself. Both does both. Automatic lets models that call tools well do both, and small models read up front."
        >
          How the model reads sources
        </label>
      </div>
      <Select
        id={`reading-${id}`}
        size="sm"
        className="reading-select"
        value={mode ?? ''}
        disabled={busy === true}
        aria-label="How the model reads this notebook's sources"
        onChange={(e) => onChange(e.target.value === '' ? null : (e.target.value as SourcesMode))}
      >
        <option value="">Automatic</option>
        {SOURCES_MODES.map((m) => (
          <option key={m} value={m}>
            {SOURCES_MODE_LABELS[m]}
          </option>
        ))}
      </Select>
    </div>
  );
}

export function ReadingRow({ notebookId }: { notebookId: string }) {
  const notebooks = useNotebooks();
  const mode = notebooks.data?.find((n) => n.id === notebookId)?.sourcesMode ?? null;
  const [busy, setBusy] = useState(false);
  return (
    <ReadingControl
      id={notebookId}
      mode={mode}
      busy={busy}
      onChange={async (next) => {
        setBusy(true);
        await setSourcesMode(notebookId, next);
        setBusy(false);
      }}
    />
  );
}

/** The warning when marked sources did not fit; nothing at all when they did. */
export function WarningLine({ warning }: { warning: string | null | undefined }) {
  if (!warning) return null;
  return (
    <p className="lang-hint" role="note" data-testid="always-include-warning">
      <Icon name="warn" size={13} />
      <span style={{ overflowWrap: 'anywhere' }}>{warning}</span>
    </p>
  );
}

export function AlwaysIncludeWarning({ notebookId }: { notebookId: string }) {
  const notebooks = useNotebooks();
  const marked = (notebooks.data?.find((n) => n.id === notebookId)?.alwaysInclude?.length ?? 0) > 0;
  const state = useAlwaysInclude(notebookId, marked);
  return <WarningLine warning={marked ? state.data?.warning : null} />;
}
