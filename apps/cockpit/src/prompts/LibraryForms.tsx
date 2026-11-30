/**
 * ------------------------------------------------------------------
 *  Title    |  The library's forms: a prompt, a transformation, a persona
 *  Ref      |  W3 · contracts/prompts.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Make or change one saved thing. A prompt is a name and
 *           |  words with {{blanks}}; a transformation is words that run
 *           |  on a source, an optional model and "run on every new
 *           |  source"; a persona is a short prompt, a model and a tool
 *           |  preset.
 *  How      |  One form per kind, each saving through prompts/api.ts.
 *           |  The blanks a prompt asks for are listed as you type, read
 *           |  by contracts' variablesOf (the form Core fills uses the
 *           |  same function). A model that no longer exists stays in
 *           |  the list, marked, so a saved persona is never changed
 *           |  silently by opening it.
 *  Note     |  A transformation has no blanks: the source is added for
 *           |  you, so the form says so and Core refuses a body with
 *           |  one.
 * ------------------------------------------------------------------
 */

import { Button, Input, Select, Switch, TextArea } from '@nvx/aperture';
import {
  PERSONA_PROMPT_MAX,
  type PersonaView,
  PROMPT_BODY_MAX,
  type SavedPrompt,
  variablesOf,
} from '@nvx/contracts';
import { useId, useState } from 'react';
import { ApiCallError } from '../lib/api';
import { useModels } from '../lib/data';
import { presetName, useToolPresets } from '../scopes/api';
import { createPersona, createPrompt, updatePersona, updatePrompt } from './api';

const words = (error: unknown) =>
  error instanceof ApiCallError
    ? `${error.body.error.title}. ${error.body.error.hint}`
    : "That didn't reach Core. Check that NVX Ancile is running, then try again.";

/** Where a saved thing shows: every notebook, or only this one. */
function Where({
  value,
  onChange,
  notebookId,
  locked,
}: {
  value: string | null;
  onChange: (v: string | null) => void;
  notebookId: string | null;
  locked: boolean;
}) {
  const id = useId();
  // Nothing to choose between: no notebook is open and this one is for every notebook.
  if (!notebookId && value === null) return null;
  return (
    <label className="field" htmlFor={id}>
      <span>Where it shows</span>
      <Select
        id={id}
        value={value === null ? 'all' : 'one'}
        disabled={locked}
        onChange={(e) => onChange(e.target.value === 'one' ? (value ?? notebookId) : null)}
      >
        <option value="all">Every notebook</option>
        <option value="one">
          {value && value !== notebookId ? 'One notebook only' : 'This notebook only'}
        </option>
      </Select>
      {locked ? <span className="field__hint">Where it shows cannot change once it is saved.</span> : null}
    </label>
  );
}

/** The model a thing asks first: the default, or one of your models (a gone one is kept, and marked). */
function ModelSelect({
  value,
  onChange,
  none,
}: {
  value: string | null;
  onChange: (v: string | null) => void;
  none: string;
}) {
  const id = useId();
  const models = useModels({ all: true });
  const list = (models.data ?? []).filter((m) => m.chat !== false && m.status === 'ready');
  const missing = value && !(models.data ?? []).some((m) => m.id === value);
  return (
    <label className="field" htmlFor={id}>
      <span>Model</span>
      <Select id={id} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">{none}</option>
        {missing ? <option value={value}>{value} (no longer available)</option> : null}
        {list.map((m) => (
          <option key={m.id} value={m.id}>
            {m.name}
          </option>
        ))}
      </Select>
    </label>
  );
}

function Actions({
  busy,
  fail,
  save,
  cancel,
  label,
  disabled,
}: {
  busy: boolean;
  fail: string | null;
  save: () => void;
  cancel: () => void;
  label: string;
  disabled: boolean;
}) {
  return (
    <>
      {fail ? (
        <p className="field__error" role="alert">
          {fail}
        </p>
      ) : null}
      <div className="ap-dialog__actions">
        <Button type="button" variant="quiet" onClick={cancel}>
          Cancel
        </Button>
        <Button type="button" variant="primary" disabled={busy || disabled} onClick={save}>
          {busy ? 'Saving' : label}
        </Button>
      </div>
    </>
  );
}

/** A prompt, or a transformation (a prompt that runs on a source). */
export function PromptEditor({
  was,
  kind,
  notebookId,
  onDone,
}: {
  was: SavedPrompt | null;
  kind: 'prompt' | 'transformation';
  notebookId: string | null;
  onDone: () => void;
}) {
  const nid = useId();
  const bid = useId();
  const [name, setName] = useState(was?.name ?? '');
  const [body, setBody] = useState(was?.body ?? '');
  const [where, setWhere] = useState<string | null>(was ? was.notebook_id : null);
  const [model, setModel] = useState<string | null>(was?.model ?? null);
  const [apply, setApply] = useState(was?.apply_to_new_sources ?? false);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const vars = variablesOf(body);
  const isT = kind === 'transformation';

  const save = async () => {
    setBusy(true);
    setFail(null);
    try {
      if (was)
        await updatePrompt(was.id, {
          name: name.trim(),
          body,
          ...(isT && { model, apply_to_new_sources: apply }),
        });
      else
        await createPrompt({
          kind,
          name: name.trim(),
          body,
          notebook_id: where,
          ...(isT && { model, apply_to_new_sources: apply }),
        });
      onDone();
    } catch (error) {
      setFail(words(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pmt-lib__form">
      <label className="field" htmlFor={nid}>
        <span>Name</span>
        <Input id={nid} value={name} maxLength={80} autoFocus onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field" htmlFor={bid}>
        <span>{isT ? 'What to do with each source' : 'Prompt'}</span>
        <TextArea
          id={bid}
          className="pmt-lib__body"
          rows={isT ? 5 : 7}
          maxLength={PROMPT_BODY_MAX}
          value={body}
          placeholder={
            isT
              ? 'For example: List the key points and the figures in this source.'
              : 'For example: Summarise {{topic}} for {{audience}}.'
          }
          onChange={(e) => setBody(e.target.value)}
        />
        <span className="field__hint">
          {isT
            ? 'The source is added for you, so no {{blanks}} here.'
            : vars.length
              ? `Asks for: ${vars.join(', ')}.`
              : 'Put {{name}} where you want to fill something in each time.'}
        </span>
      </label>
      {isT ? (
        <>
          <ModelSelect value={model} onChange={setModel} none="Let NVX Ancile choose a helper model" />
          <div className="pmt-lib__switch">
            <Switch
              checked={apply}
              onChange={setApply}
              label="Run on every new source"
              describedBy={`${bid}-apply`}
            />
            <span id={`${bid}-apply`}>
              Run on every new source
              <span className="field__hint"> The result is saved on the source, and search can find it.</span>
            </span>
          </div>
        </>
      ) : null}
      <Where value={where} onChange={setWhere} notebookId={notebookId} locked={!!was} />
      <Actions
        busy={busy}
        fail={fail}
        save={() => void save()}
        cancel={onDone}
        label={was ? 'Save changes' : isT ? 'Save transformation' : 'Save prompt'}
        disabled={!name.trim() || !body.trim()}
      />
    </div>
  );
}

export function PersonaEditor({
  was,
  notebookId,
  onDone,
}: {
  was: PersonaView | null;
  notebookId: string | null;
  onDone: () => void;
}) {
  const nid = useId();
  const pid = useId();
  const tid = useId();
  const presets = useToolPresets();
  const [name, setName] = useState(was?.name ?? '');
  const [prompt, setPrompt] = useState(was?.prompt ?? '');
  const [model, setModel] = useState<string | null>(was?.model ?? null);
  const [preset, setPreset] = useState<string | null>(was?.tool_preset ?? null);
  const [where, setWhere] = useState<string | null>(was ? was.notebook_id : null);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  const list = presets.data ?? [];
  const missing = preset && !list.some((p) => p.id === preset);

  const save = async () => {
    setBusy(true);
    setFail(null);
    try {
      if (was) await updatePersona(was.id, { name: name.trim(), prompt, model, tool_preset: preset });
      else
        await createPersona({
          name: name.trim(),
          prompt,
          model,
          tool_preset: preset,
          notebook_id: where,
        });
      onDone();
    } catch (error) {
      setFail(words(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="pmt-lib__form">
      <label className="field" htmlFor={nid}>
        <span>Name</span>
        <Input id={nid} value={name} maxLength={60} autoFocus onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="field" htmlFor={pid}>
        <span>Who the assistant is</span>
        <TextArea
          id={pid}
          className="pmt-lib__body"
          rows={4}
          maxLength={PERSONA_PROMPT_MAX}
          value={prompt}
          placeholder="For example: You are a strict code reviewer. Name the risk first, then the fix."
          onChange={(e) => setPrompt(e.target.value)}
        />
        <span className="field__hint" data-num>
          {prompt.length.toLocaleString('en-GB')} / {PERSONA_PROMPT_MAX.toLocaleString('en-GB')}
        </span>
      </label>
      <ModelSelect value={model} onChange={setModel} none="Keep the thread’s model" />
      <label className="field" htmlFor={tid}>
        <span>Tools</span>
        <Select id={tid} value={preset ?? ''} onChange={(e) => setPreset(e.target.value || null)}>
          <option value="">Leave the thread’s tools as they are</option>
          {missing ? <option value={preset}>{presetName(list, preset)} (no longer exists)</option> : null}
          {list.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </Select>
        <span className="field__hint">A tool preset only narrows what a thread may use.</span>
      </label>
      <Where value={where} onChange={setWhere} notebookId={notebookId} locked={!!was} />
      <Actions
        busy={busy}
        fail={fail}
        save={() => void save()}
        cancel={onDone}
        label={was ? 'Save changes' : 'Save persona'}
        disabled={!name.trim() || !prompt.trim()}
      />
    </div>
  );
}
