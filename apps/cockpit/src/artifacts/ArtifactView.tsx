/**
 * ------------------------------------------------------------------
 *  Title    |  Artifact view
 *  Ref      |  docs/artifacts.md · DESIGN.md §13
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  What an artifact window shows below its head: the
 *           |  preview or the code, the versions the thread made of
 *           |  it, the one risky switch (network) behind an explicit,
 *           |  explained step, and the offers (copy or download asked
 *           |  by the artifact) that wait until the person accepts or
 *           |  dismisses them. The same view fills a window, a tab in
 *           |  the main area and a pop-out window of its own.
 *  How      |  `useArtifactData` reads the thread's list and works out
 *           |  the record and version shown. Previews of HTML, SVG,
 *           |  React and Mermaid run in ArtifactFrame (sandboxed);
 *           |  Markdown and code are drawn by the Cockpit. While a
 *           |  window is held (`shield`) a clear layer sits over the
 *           |  preview so the frame cannot take the pointer.
 *  Note     |  The sandbox's isolation is ArtifactFrame's and is not
 *           |  touched here.
 * ------------------------------------------------------------------
 */

import { Button, IconButton, Segmented } from '@nvx/aperture';
import { lazy, Suspense, useEffect, useState } from 'react';
import { relative } from '../lib/format';
import { notify } from '../state/notify';
import { useUi } from '../state/ui';
import { MD_COMPONENTS } from '../thread/Citations';
import { CodeBlock } from '../thread/Code';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import { Icon } from '../ui/Icon';
import { StaleNotice } from '../ui/LoadFailed';
import { Markdown } from '../ui/Markdown';
import { Tip } from '../ui/primitives';
import { ArtifactFrame, type ArtifactOffer } from './ArtifactFrame';
import { FRAMED, fileName, mimeOf, saveFile, TYPE_LABEL } from './meta';
import { copyText, Offers } from './Offers';
import { artifactRecord, type OpenArtifact, useSetNetwork, useThreadArtifacts } from './store';

const CodeView = lazy(() =>
  import('../code/CodeView').then((m) => ({ default: m.CodeView })).catch(() => ({ default: FallbackCode })),
);

function FallbackCode({ value, language }: { value: string; language?: string | null }) {
  return <CodeBlock code={value} lang={language ?? null} numbers clamp={0} />;
}

type Tab = 'preview' | 'code';

/** Shared with the canvas card (Offers.tsx); ArtifactWindow takes it from here. */
export { copyText };

function Preview({
  type,
  content,
  title,
  allowNetwork,
  onOffer,
}: {
  type: Parameters<typeof ArtifactFrame>[0]['type'];
  content: string;
  title: string;
  allowNetwork: boolean;
  onOffer: (o: ArtifactOffer) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  if (!FRAMED.has(type))
    return type === 'markdown' ? (
      <div className="artifact-panel__doc">
        <Markdown className="md" controls={false} components={MD_COMPONENTS} plugins="remark">
          {content}
        </Markdown>
      </div>
    ) : null;
  return (
    <>
      <ArtifactFrame
        type={type}
        content={content}
        title={title}
        allowNetwork={allowNetwork}
        onOffer={onOffer}
        onError={setError}
        className="artifact-panel__frame"
      />
      {error ? (
        <p className="artifact-panel__runtime-error" role="status">
          <Icon name="warn" size={12} /> The artifact reported an error: {error.slice(0, 200)}
        </p>
      ) : null}
    </>
  );
}

function NetworkSwitch({
  on,
  changedAt,
  busy,
  onChange,
}: {
  on: boolean;
  changedAt: string | null;
  busy: boolean;
  onChange: (allow: boolean) => void;
}) {
  const [asking, setAsking] = useState(false);
  if (on)
    return (
      <div className="artifact-net" data-on>
        <span className="artifact-net__state">
          <Icon name="globe" size={12} /> Network on{changedAt ? ` since ${relative(changedAt)}` : ''}
        </span>
        <Button type="button" variant="link" disabled={busy} onClick={() => onChange(false)}>
          Turn off
        </Button>
      </div>
    );
  return (
    <div className="artifact-net" data-asking={asking || undefined}>
      {asking ? (
        <>
          <span className="artifact-net__risk">
            It could send what it shows to any https site. Your files and NVX Ancile stay out of reach.
          </span>
          <span className="artifact-net__actions">
            <Button type="button" size="sm" onClick={() => setAsking(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={busy}
              onClick={() => {
                setAsking(false);
                onChange(true);
              }}
            >
              Allow network
            </Button>
          </span>
        </>
      ) : (
        <>
          <span className="artifact-net__state">
            <Icon name="lock" size={12} /> Network off
          </span>
          <Button type="button" variant="link" onClick={() => setAsking(true)}>
            Allow network…
          </Button>
        </>
      )}
    </div>
  );
}

/** The record and the version an open artifact shows: Core's list when it has one, else the card's own copy. */
export function useArtifactData(open: OpenArtifact) {
  const demo = useUi((s) => s.demo);
  const list = useThreadArtifacts(!demo ? open.threadId : null);
  const record = artifactRecord(open, list.data);
  const versions = record.versions;
  const latestForMessage = versions.findLast((v) => v.message_id === open.messageId)?.version;
  const current =
    versions.find((v) => v.version === (open.version ?? latestForMessage ?? versions.length)) ??
    versions[versions.length - 1];
  const at = current ? versions.indexOf(current) : 0;
  return { list, record, versions, current, at };
}

/** Copy and download for the version shown: the head's two quiet tools. */
export function ArtifactTools({ open, inline = true }: { open: OpenArtifact; inline?: boolean }) {
  const { record, current } = useArtifactData(open);
  if (!current) return null;
  const download = () =>
    saveFile(fileName(current.type, record.key, current.language), mimeOf(current.type), current.content);
  return (
    <span className="artifact-panel__tools" data-inline={inline || undefined}>
      <Tip label="Copy the code">
        <IconButton
          type="button"
          size="sm"
          label="Copy the code"
          tip={false}
          onClick={() => copyText(current.content, 'Code')}
        >
          <Icon name="copy" size={14} />
        </IconButton>
      </Tip>
      <Tip label="Download">
        <IconButton type="button" size="sm" label="Download" tip={false} onClick={download}>
          <Icon name="download" size={14} />
        </IconButton>
      </Tip>
    </span>
  );
}

/** The words under a window's title: the kind, the language, when it was made, and where it came from. */
export function useArtifactSub(open: OpenArtifact): string {
  const { record, current } = useArtifactData(open);
  if (!current) return '';
  return [
    TYPE_LABEL[current.type],
    current.language && current.type === 'code' ? current.language : '',
    record.local ? '' : relative(current.created_at),
    current.on_path === false ? 'from another branch' : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function ArtifactView({
  open,
  onPick,
}: {
  open: OpenArtifact;
  onPick: (version: number | null) => void;
}) {
  const { list, record, versions, current, at } = useArtifactData(open);
  const setNetwork = useSetNetwork(open.threadId);
  const [tab, setTab] = useState<Tab>('preview');
  const [offers, setOffers] = useState<ArtifactOffer[]>([]);
  const key = `${open.threadId}:${open.artifact.key}`;

  // biome-ignore lint/correctness/useExhaustiveDependencies: reset per artifact
  useEffect(() => {
    setTab(FRAMED.has(open.artifact.type) ? 'preview' : open.artifact.type === 'code' ? 'code' : 'preview');
    setOffers([]);
  }, [key]);

  if (!current) return null;
  const offer = (o: ArtifactOffer) => setOffers((l) => [...l, o].slice(-5));
  const showsCode = tab === 'code' || !(FRAMED.has(current.type) || current.type === 'markdown');

  return (
    <>
      <div className="artifact-panel__bar">
        {FRAMED.has(current.type) || current.type === 'markdown' ? (
          <Segmented
            label="Show"
            value={tab}
            onChange={setTab}
            options={[
              { value: 'preview', label: 'Preview' },
              { value: 'code', label: 'Code' },
            ]}
          />
        ) : (
          <span />
        )}
        {versions.length > 1 ? (
          <div className="artifact-versions" role="group" aria-label="Versions">
            <IconButton
              type="button"
              size="sm"
              label="Earlier version"
              disabled={at === 0}
              onClick={() => onPick(versions[at - 1]?.version ?? null)}
            >
              <Icon name="chevronLeft" size={13} />
            </IconButton>
            <span className="artifact-versions__label" aria-live="polite">
              Version {current.version} of {versions.length}
            </span>
            <IconButton
              type="button"
              size="sm"
              label="Later version"
              disabled={at === versions.length - 1}
              onClick={() => onPick(versions[at + 1]?.version ?? null)}
            >
              <Icon name="chevronRight" size={13} />
            </IconButton>
          </div>
        ) : null}
      </div>

      {FRAMED.has(current.type) && current.type !== 'svg' ? (
        <NetworkSwitch
          on={record.allow_network}
          changedAt={record.network_changed_at}
          busy={setNetwork.isPending}
          onChange={(allow) => {
            if (record.local || !open.threadId) {
              notify({
                level: 'info',
                title: 'Network stays off here',
                body: 'Only artifacts in a saved thread can be allowed the network.',
              });
              return;
            }
            setNetwork.mutate(
              { key: record.key, allow },
              {
                onError: () =>
                  notify({
                    level: 'error',
                    title: 'The setting was not saved',
                    body: 'The network stays off. Check NVX Ancile is running and try again.',
                  }),
              },
            );
          }}
        />
      ) : null}

      {/* The card's own copy stays on screen; say the thread's versions did not load. */}
      {list.isError ? (
        <StaleNotice
          error={list.error}
          what="This artifact's versions"
          note={list.data ? undefined : 'This is the copy in the answer.'}
          onRetry={() => list.refetch()}
        />
      ) : null}

      <Offers offers={offers} onDone={(i) => setOffers((l) => l.filter((_, k) => k !== i))} />

      <div className="artifact-panel__body" data-tab={tab}>
        {showsCode ? (
          <div className="artifact-panel__code">
            <ErrorBoundary scope="artifact" key={`c-${current.version}`}>
              <Suspense fallback={<FallbackCode value={current.content} language={current.language} />}>
                <CodeView value={current.content} language={current.language ?? current.type} readOnly />
              </Suspense>
            </ErrorBoundary>
          </div>
        ) : (
          <ErrorBoundary scope="artifact" key={`p-${current.version}`}>
            <Preview
              key={current.version}
              type={current.type}
              content={current.content}
              title={`${current.title}, version ${current.version}`}
              allowNetwork={record.allow_network}
              onOffer={offer}
            />
          </ErrorBoundary>
        )}
      </div>
    </>
  );
}
