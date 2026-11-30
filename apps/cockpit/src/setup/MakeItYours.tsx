/**
 * ------------------------------------------------------------------
 *  Title    |  First run: make it yours, and the first notebook
 *  Ref      |  ROADMAP SU1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Two short, skippable steps of first run: how it should
 *           |  look (theme, accent, density), and a first notebook
 *           |  with files dragged in.
 *  How      |  The look is the real preferences: choosing changes the
 *           |  window you are looking at, which is the live preview,
 *           |  and it is the same setting Settings → Look
 *           |  holds. The notebook step makes the notebook, then hands
 *           |  its files to the upload queue; nothing is made until
 *           |  you press the button.
 *  Note     |  Both can be skipped with their defaults, and neither
 *           |  is needed for a first answer.
 * ------------------------------------------------------------------
 */

import { Button, Input, Segmented } from '@nvx/aperture';
import { ACCENTS } from '@nvx/contracts/prefs';
import { useNavigate } from '@tanstack/react-router';
import { type CSSProperties, useState } from 'react';
import { createNotebook } from '../lib/notebooks';
import { themeWord } from '../light/plan';
import { useUploads } from '../sources/uploads';
import { usePrefs } from '../state/prefs';
import { worldPatch } from '../state/ui';
import '../styles/setup.css';
import { FilePicker } from '../ui/filepick/FilePicker';
import { Icon } from '../ui/Icon';

const ACCENT_LABEL: Record<(typeof ACCENTS)[number], string> = {
  ultraviolet: 'Ultraviolet',
  iris: 'Iris',
  orchid: 'Orchid',
  rose: 'Rose',
  ember: 'Ember',
  jade: 'Jade',
  graphite: 'Graphite',
};
const ACCENT_SWATCH: Record<(typeof ACCENTS)[number], string> = {
  ultraviolet: '#9d86ff',
  iris: '#8ea4ff',
  orchid: '#d28bff',
  rose: '#ff7fa6',
  ember: '#ff8f66',
  jade: '#4fd69e',
  graphite: '#d7dbe2',
};

export function MakeItYours() {
  const a = usePrefs((s) => s.prefs.appearance);
  const density = usePrefs((s) => s.prefs.layout.density);
  const set = usePrefs((s) => s.set);
  return (
    <div className="lookstep">
      <div className="lookstep__row">
        <span className="lookstep__label" id="look-theme">
          Theme
        </span>
        <Segmented
          label="Theme"
          value={themeWord(a)}
          onChange={(theme) => set('appearance', worldPatch(theme, a.schedule))}
          options={[
            { value: 'system', label: 'Match my computer' },
            { value: 'dark', label: 'Dark', icon: <Icon name="moon" size={13} /> },
            { value: 'light', label: 'Light', icon: <Icon name="sun" size={13} /> },
          ]}
        />
      </div>
      <div className="lookstep__row">
        <span className="lookstep__label">Accent</span>
        <div className="swatches" role="radiogroup" aria-label="Accent">
          {ACCENTS.map((x) => (
            <button
              key={x}
              type="button"
              role="radio"
              aria-checked={a.accent === x}
              className="swatch"
              style={{ '--swatch': ACCENT_SWATCH[x] } as CSSProperties}
              onClick={() => set('appearance', { accent: x })}
            >
              <span className="swatch__chip" aria-hidden="true" />
              <span className="swatch__label">{ACCENT_LABEL[x]}</span>
            </button>
          ))}
        </div>
      </div>
      <div className="lookstep__row">
        <span className="lookstep__label">Density</span>
        <Segmented
          label="Density"
          value={density}
          onChange={(d) => set('layout', { density: d })}
          options={[
            { value: 'compact', label: 'Compact' },
            { value: 'comfortable', label: 'Comfortable' },
            { value: 'spacious', label: 'Spacious' },
          ]}
        />
      </div>
      <p className="mute">The window changes as you choose. More is in Settings, any time.</p>
    </div>
  );
}

export function FirstNotebook() {
  const [title, setTitle] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ id: string; files: number } | null>(null);
  const add = useUploads((s) => s.add);
  const navigate = useNavigate();

  const make = async () => {
    setBusy(true);
    const nb = await createNotebook({ title: title.trim() || 'My first notebook' });
    setBusy(false);
    if (!nb) return;
    if (files.length) add(nb.id, files);
    setMade({ id: nb.id, files: files.length });
    setFiles([]);
  };

  if (made)
    return (
      <p role="status" className="lookstep__done">
        <Icon name="check" size={13} /> Your notebook is made
        {made.files
          ? `. Its ${made.files} ${made.files === 1 ? 'file is' : 'files are'} being read in the background`
          : ''}
        .{' '}
        <Button
          type="button"
          variant="link"
          onClick={() => void navigate({ to: '/n/$notebookId', params: { notebookId: made.id } })}
        >
          Open it
        </Button>
      </p>
    );

  return (
    <div className="lookstep">
      <label className="field">
        <span>What is it about?</span>
        <Input
          value={title}
          maxLength={120}
          placeholder="My first notebook"
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <FilePicker
        kind="sources"
        name="Add files to the notebook"
        have={files.map((f) => f.webkitRelativePath || f.name)}
        onPick={({ files: picked }) => setFiles((f) => [...f, ...picked])}
      />
      {files.length ? (
        <ul className="lookstep__files" aria-label="Files to add">
          {files.map((f, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the same file can be chosen twice
            <li key={`${f.name}-${i}`}>{f.name}</li>
          ))}
        </ul>
      ) : null}
      <div>
        <Button type="button" variant="primary" size="sm" disabled={busy} onClick={() => void make()}>
          {busy ? 'Making it' : files.length ? 'Make the notebook and add the files' : 'Make the notebook'}
        </Button>
      </div>
    </div>
  );
}
