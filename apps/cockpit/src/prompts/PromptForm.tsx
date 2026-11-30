/**
 * ------------------------------------------------------------------
 *  Title    |  Fill in a saved prompt
 *  Ref      |  W3 · contracts/prompts.ts (fillPrompt)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  A saved prompt with {{variables}} asks for each one
 *           |  before it goes anywhere. The filled text lands in the
 *           |  composer for you to read and change; nothing is sent.
 *  How      |  One field per variable, in the order the prompt uses
 *           |  them (text typed after the command, as in
 *           |  "/summarise tides", fills the first). The preview is a
 *           |  fold, shut by default: the text is in the composer
 *           |  next, where you read it anyway. fillPrompt is the same
 *           |  function Core uses, so the preview and the server agree.
 *  Note     |  A blank field is not filled: the button waits until
 *           |  every one has words, so "{{topic}}" never reaches a
 *           |  model by accident.
 * ------------------------------------------------------------------
 */

import { Button, buttonClass, Dialog, TextArea } from '@nvx/aperture';
import { fillPrompt } from '@nvx/contracts';
import { useId, useMemo, useState } from 'react';
import { useLayer } from '../keys/dispatch';
import type { PromptRef } from './refs';

export function PromptForm({
  prompt,
  first,
  onDone,
  onClose,
}: {
  prompt: PromptRef;
  first: string;
  onDone: (text: string) => void;
  onClose: () => void;
}) {
  useLayer(true);
  const id = useId();
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(prompt.variables.map((v, i) => [v, i === 0 ? first : ''])),
  );
  const filled = useMemo(() => fillPrompt(prompt.body, values), [prompt.body, values]);
  const ready = filled.missing.length === 0;
  const use = () => {
    if (!ready) return;
    onDone(filled.text);
    onClose();
  };
  return (
    <Dialog.Root open onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content className="pmt-form" aria-describedby={`${id}-lede`}>
          <Dialog.Title>{prompt.name}</Dialog.Title>
          <p id={`${id}-lede`} className="ap-dialog__lede">
            Fill in the blanks. The prompt goes into the message box, and nothing is sent until you send it.
          </p>
          <div className="pmt-form__fields">
            {prompt.variables.map((name, i) => (
              <label key={name} className="field" htmlFor={`${id}-${name}`}>
                <span>{name.replace(/_/g, ' ')}</span>
                <TextArea
                  id={`${id}-${name}`}
                  className="pmt-form__input"
                  rows={2}
                  autoFocus={i === 0}
                  value={values[name] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [name]: e.target.value }))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      use();
                    }
                  }}
                />
              </label>
            ))}
          </div>
          <details className="pmt-form__preview">
            <summary>Preview</summary>
            <pre>{filled.text}</pre>
          </details>
          <div className="ap-dialog__actions">
            <Dialog.Close className={buttonClass({})} type="button">
              Cancel
            </Dialog.Close>
            <Button type="button" variant="primary" disabled={!ready} onClick={use}>
              Put in message box
            </Button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
