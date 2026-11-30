/**
 * ------------------------------------------------------------------
 *  Title    |  Wake and stop: a machine on your network
 *  Ref      |  roadmap CM2 · DESIGN.md §7.3 · contracts/wake.ts
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The fields that let NVX Ancile turn one of your own
 *           |  machines on (its MAC address, sent as a magic packet on
 *           |  your network) and, if you want, off again (a command run
 *           |  over SSH).
 *  How      |  WakeFields is the form, drawn from a node's saved view.
 *           |  The SSH key is write-only: it is pasted here, saved in
 *           |  the secret store and never shown again, only "A key is
 *           |  saved". WakeSettingsDialog is the lazy dialog a node's
 *           |  menu opens. Saving is yours alone (Core refuses a script).
 * ------------------------------------------------------------------
 */

import { Button, Dialog, Input, TextArea } from '@nvx/aperture';
import { useState } from 'react';
import { useLayer } from '../keys/dispatch';
import { ApiCallError } from '../lib/api';
import { ErrorState } from '../ui/ErrorState';
import { EmptyState, Skeleton } from '../ui/primitives';
import { saveWake, useWakeSettings, type WakeSettingsBody, type WakeSettingsView } from './wake';
import '../styles/wake.css';

const MAC = /^[0-9a-f]{2}([:-])[0-9a-f]{2}(\1[0-9a-f]{2}){4}$/i;

export function subnetWords(subnet: WakeSettingsView['subnet'], host: string | null): string | null {
  if (subnet === 'other')
    return `${host ?? 'This machine'} is on another network. Wake packets don't cross routers: set the broadcast address of its network below, or wake it from a machine on the same network.`;
  if (subnet === 'unknown')
    return 'NVX Ancile cannot tell whether this machine is on the same network. If it does not wake, set the broadcast address of its network below.';
  return null;
}

export function WakeFields({
  nodeName,
  view,
  busy,
  onSave,
  onCancel,
}: {
  nodeName: string;
  view: WakeSettingsView;
  busy: boolean;
  onSave: (body: WakeSettingsBody) => void;
  onCancel: () => void;
}) {
  const [mac, setMac] = useState(view.mac ?? '');
  const [broadcast, setBroadcast] = useState(view.broadcast ?? '');
  const [stop, setStop] = useState(!!view.ssh);
  const [host, setHost] = useState(view.ssh?.host ?? view.host ?? '');
  const [port, setPort] = useState(String(view.ssh?.port ?? 22));
  const [user, setUser] = useState(view.ssh?.user ?? '');
  const [command, setCommand] = useState(view.ssh?.command ?? '');
  const [key, setKey] = useState('');
  const [removeKey, setRemoveKey] = useState(false);

  const macBad = mac.trim() !== '' && !MAC.test(mac.trim());
  const portNum = Number(port);
  const stopBad =
    stop && (!host.trim() || !user.trim() || !command.trim() || !(portNum >= 1 && portNum <= 65_535));
  const needsKey = stop && !view.key_saved && !key.trim();
  const note = subnetWords(view.subnet, view.host);

  const submit = () => {
    if (macBad || stopBad || busy) return;
    onSave({
      mac: mac.trim() || null,
      broadcast: broadcast.trim() || null,
      ssh: stop ? { host: host.trim(), port: portNum, user: user.trim(), command: command.trim() } : null,
      ...(stop && key.trim() ? { private_key: key.trim() } : {}),
      ...(!stop || removeKey ? { private_key: null } : {}),
    });
  };

  return (
    <form
      className="wake-fields"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <label className="field">
        <span>MAC address</span>
        <Input
          value={mac}
          onChange={(e) => setMac(e.target.value)}
          placeholder="3c:7c:3f:1a:2b:4d"
          spellCheck={false}
          autoComplete="off"
          aria-invalid={macBad || undefined}
          aria-describedby="wake-mac-hint"
        />
        <span id="wake-mac-hint" className="field__hint" data-bad={macBad || undefined}>
          {macBad
            ? 'Six pairs of hex digits, like 3c:7c:3f:1a:2b:4d.'
            : `Found in ${nodeName}'s network settings. Wake-on-LAN must be on in its BIOS and network card.`}
        </span>
      </label>
      <label className="field">
        <span>Broadcast address (optional)</span>
        <Input
          value={broadcast}
          onChange={(e) => setBroadcast(e.target.value)}
          placeholder="192.168.1.255"
          spellCheck={false}
          autoComplete="off"
        />
        {note ? (
          <span className="field__hint" role="note">
            {note}
          </span>
        ) : null}
      </label>

      <label className="field field--inline wake-fields__toggle">
        <input type="checkbox" checked={stop} onChange={(e) => setStop(e.target.checked)} />
        <span>Stop it over SSH when the idle rule says so</span>
      </label>

      {stop ? (
        <div className="wake-fields__ssh">
          <div className="wake-fields__row">
            <label className="field">
              <span>Host</span>
              <Input
                value={host}
                onChange={(e) => setHost(e.target.value)}
                spellCheck={false}
                autoComplete="off"
              />
            </label>
            <label className="field wake-fields__port">
              <span>Port</span>
              <Input
                type="number"
                min={1}
                max={65535}
                value={port}
                onChange={(e) => setPort(e.target.value)}
              />
            </label>
          </div>
          <label className="field">
            <span>User</span>
            <Input
              value={user}
              onChange={(e) => setUser(e.target.value)}
              spellCheck={false}
              autoComplete="off"
            />
          </label>
          <label className="field">
            <span>Stop command</span>
            <Input
              value={command}
              onChange={(e) => setCommand(e.target.value)}
              placeholder="sudo systemctl suspend"
              spellCheck={false}
              autoComplete="off"
            />
          </label>
          <label className="field">
            <span>SSH private key</span>
            <TextArea
              className="wake-fields__key"
              value={key}
              onChange={(e) => {
                setKey(e.target.value);
                setRemoveKey(false);
              }}
              rows={4}
              placeholder={
                view.key_saved
                  ? 'A key is saved. Paste a new one to replace it.'
                  : '-----BEGIN OPENSSH PRIVATE KEY-----'
              }
              spellCheck={false}
              autoComplete="off"
              aria-describedby="wake-key-hint"
            />
            <span id="wake-key-hint" className="field__hint">
              Kept in the secret store on this computer. It is never shown again, never saved in settings and
              never logged. A key with a passphrase cannot be used.
            </span>
          </label>
          {view.key_saved ? (
            <label className="field field--inline">
              <input type="checkbox" checked={removeKey} onChange={(e) => setRemoveKey(e.target.checked)} />
              <span>Remove the saved key</span>
            </label>
          ) : null}
          {needsKey ? (
            <p className="field__hint" role="note">
              Without a key the stop command cannot run. Paste one, or turn the stop command off.
            </p>
          ) : null}
        </div>
      ) : null}

      <div className="ap-dialog__actions">
        <Button type="button" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" variant="primary" disabled={macBad || stopBad || busy}>
          {busy ? 'Saving…' : 'Save wake settings'}
        </Button>
      </div>
    </form>
  );
}

export function WakeSettingsDialog({
  node,
  onClose,
}: {
  node: { id: string; name: string } | null;
  onClose: () => void;
}) {
  useLayer(Boolean(node));
  const view = useWakeSettings(node?.id ?? '', Boolean(node));
  const [busy, setBusy] = useState(false);
  return (
    <Dialog.Root open={Boolean(node)} onOpenChange={(o) => !o && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content className="wake-dialog" aria-describedby="wake-dialog-desc">
          <Dialog.Title>Wake and stop {node?.name}</Dialog.Title>
          <p id="wake-dialog-desc" className="ap-dialog__lede">
            Lets NVX Ancile turn this machine on when a thread needs it, and off when it sits idle.
          </p>
          {view.isPending ? (
            <Skeleton lines={5} label="Reading the wake settings" />
          ) : view.isError || !node ? (
            view.error instanceof ApiCallError ? (
              <ErrorState error={view.error.body} onRetry={() => view.refetch()} retry="always" />
            ) : (
              <EmptyState
                icon="alert"
                title="The Controller did not answer"
                body="Check that it is running, then try again."
              />
            )
          ) : (
            <WakeFields
              nodeName={node.name}
              view={view.data}
              busy={busy}
              onCancel={onClose}
              onSave={(body) => {
                setBusy(true);
                void saveWake(node.id, node.name, body).then((ok) => {
                  setBusy(false);
                  if (ok) onClose();
                });
              }}
            />
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
