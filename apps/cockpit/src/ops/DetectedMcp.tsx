/**
 * ------------------------------------------------------------------
 *  Title    |  Servers found in other apps, and "Use in NVX Ancile"
 *  Ref      |  EH1e · McpPool.tsx
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The part of the MCP list that talks to Core about
 *           |  servers in Codex, GitHub Copilot and Cursor: the
 *           |  list under "Show all", and the dialog that copies one
 *           |  into NVX Ancile after showing what moves.
 *  How      |  GET /mcp/detected (files only) is read by the list; a
 *           |  button asks Codex for its own report too
 *           |  (?status=1). The dialog reads
 *           |  GET /mcp/detected/:app/:name/preview, then POSTs
 *           |  .../import with `consent` when any value is secret.
 *           |  Loaded when Show all is opened (a lazy chunk).
 *  Note     |  A value never comes to the Cockpit: only the names of
 *           |  what is secret.
 * ------------------------------------------------------------------
 */

import { Button, Dialog } from '@nvx/aperture';
import type {
  ApiError,
  DetectedMcpServer,
  McpDetection,
  McpImportPreview,
  McpServerView,
} from '@nvx/contracts';
import { useMutation } from '@tanstack/react-query';
import { type FormEvent, useEffect, useState } from 'react';
import { useLayer } from '../keys/dispatch';
import { ApiCallError, api } from '../lib/api';
import { queryClient } from '../lib/query';
import { notify } from '../state/notify';
import { ErrorState } from '../ui/ErrorState';
import { reportFailure } from './common';
import { DetectedImportForm, DetectedList } from './McpPool';
import { fetchDetected, MCP_DETECTED_KEY, MCP_SERVERS_KEY, putServer, TOOLS_KEY } from './mcp';

const base = (s: Pick<DetectedMcpServer, 'app' | 'name'>) =>
  `/mcp/detected/${encodeURIComponent(s.app)}/${encodeURIComponent(s.name)}`;

function UseDetectedDialog({
  server,
  onOpenChange,
}: {
  server: DetectedMcpServer;
  onOpenChange: (open: boolean) => void;
}) {
  useLayer(true);
  const [preview, setPreview] = useState<McpImportPreview | null>(null);
  const [failure, setFailure] = useState<ApiError | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: read once when the dialog opens
  useEffect(() => {
    api
      .get<McpImportPreview>(`${base(server)}/preview`)
      .then(setPreview)
      .catch((err: unknown) => {
        if (err instanceof ApiCallError) setFailure(err.body);
        else reportFailure(err, 'Reading the server');
      });
  }, []);

  const copy = async (e: FormEvent) => {
    e.preventDefault();
    if (!preview || busy) return;
    setBusy(true);
    setFailure(null);
    try {
      const saved = await api.post<McpServerView>(`${base(server)}/import`, {
        ancile_name: preview.ancile_name,
        consent,
        update: preview.existing === 'different',
      });
      if (saved && typeof saved === 'object' && 'id' in saved) putServer(queryClient, saved);
      void queryClient.invalidateQueries({ queryKey: MCP_SERVERS_KEY });
      void queryClient.invalidateQueries({ queryKey: MCP_DETECTED_KEY });
      void queryClient.invalidateQueries({ queryKey: TOOLS_KEY });
      notify({
        level: saved.status === 'error' ? 'warn' : 'success',
        title: `${saved.name} is in NVX Ancile`,
        body:
          saved.status === 'error'
            ? (saved.last_error ?? 'It did not connect. Open it in the list and press Test.')
            : 'Every model and engine reaches it through NVX Ancile now.',
      });
      onOpenChange(false);
    } catch (err) {
      if (err instanceof ApiCallError) setFailure(err.body);
      else reportFailure(err, 'Copying the server');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog.Root open onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay />
        <Dialog.Content className="mcp-dialog" aria-describedby="found-lede">
          <Dialog.Title>Use {server.name} in NVX Ancile</Dialog.Title>
          <p id="found-lede" className="ap-dialog__lede">
            This copies how the server starts into NVX Ancile's own list, where every call is checked as it
            runs. Nothing in the other app changes.
          </p>
          {preview ? (
            <DetectedImportForm
              preview={preview}
              consent={consent}
              onConsent={setConsent}
              onSubmit={(e) => void copy(e)}
              onCancel={() => onOpenChange(false)}
              busy={busy}
              error={failure ? <ErrorState error={failure} compact /> : null}
            />
          ) : failure ? (
            <>
              <ErrorState error={failure} compact />
              <div className="ap-dialog__actions">
                <Dialog.Close asChild>
                  <Button type="button">Close</Button>
                </Dialog.Close>
              </div>
            </>
          ) : (
            <p className="mute">Reading the server…</p>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** The "Found in other apps" block under Show all. */
export function DetectedMcpSection({ found }: { found: McpDetection[] }) {
  const [using, setUsing] = useState<DetectedMcpServer | null>(null);
  const ask = useMutation({
    mutationFn: () => fetchDetected(true),
    onSuccess: (items) => queryClient.setQueryData(MCP_DETECTED_KEY, items),
    onError: (e) => reportFailure(e, 'Asking Codex'),
  });
  return (
    <>
      <DetectedList
        items={found}
        onUse={setUsing}
        onRefresh={() => ask.mutate()}
        refreshing={ask.isPending}
      />
      {using ? <UseDetectedDialog server={using} onOpenChange={(o) => !o && setUsing(null)} /> : null}
    </>
  );
}

export default DetectedMcpSection;
