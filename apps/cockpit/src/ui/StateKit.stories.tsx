/**
 * ------------------------------------------------------------------
 *  Title    |  Stories: the state kit
 *  Ref      |  LI1 · docs/testing.md (States gallery)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The pieces every screen uses to say "not ready": the
 *           |  labelled skeleton, the empty state that teaches the
 *           |  next step, the failed read in Core's own words with
 *           |  Try again, the stale-data line, and the connection
 *           |  banner. Each row of 0.2.0 reuses them, so each is
 *           |  checked here once, with the words that run long.
 * ------------------------------------------------------------------
 */

import { ApiError } from '@nvx/contracts';
import { coreError } from '../../testbed/gallery/core';
import { defineStories, fixture, na } from '../../testbed/gallery/define';
import type { StoryCtx } from '../../testbed/gallery/types';
import { ApiCallError, OfflineError } from '../lib/api';
import { useConnection } from '../lib/connection';
import { ConnectionBanner } from '../shell/ConnectionBanner';
import { ErrorState } from './ErrorState';
import { LoadFailed, StaleNotice } from './LoadFailed';
import { EmptyState, Skeleton } from './primitives';

const pad = (node: React.ReactNode) => <div style={{ padding: 8 }}>{node}</div>;

const apiError = (c: StoryCtx, code: string, title: string, hint: string, retryable = true) => {
  const body = coreError(code, c.hard ? c.str.title : title, c.hard ? c.str.paragraph : hint, retryable);
  return fixture(ApiError, {
    error: {
      ...body.error,
      trace_id: 'a1b2c3d4e5f60718293a4b5c6d7e8f90',
      detail: c.hard ? c.str.url : 'postgres: connection refused',
      attempts: [
        { target: c.hard ? c.str.model : 'anthropic/claude-sonnet-5-5', class: 'transient', ms: 30_000 },
        { target: 'openai/gpt-5.5', class: 'capacity', ms: 412 },
      ],
    },
  });
};

const failedRead = (c: StoryCtx, code: string, title: string, hint: string) =>
  pad(
    <LoadFailed
      what={c.hard ? c.str.title : 'Sources'}
      error={new ApiCallError(500, apiError(c, code, title, hint))}
      onRetry={() => undefined}
    />,
  );

export default defineStories({
  id: 'ui.state-kit',
  title: 'State kit',
  minTile: [240, 80],
  maturity: 'draft',
  meta: { layer: 2, intent: 'read', attention: 'low' },
  states: {
    loading: (c) => pad(<Skeleton lines={c.hard ? 8 : 4} label={c.hard ? c.str.title : 'Loading sources'} />),
    empty: (c) =>
      pad(
        <EmptyState
          icon="sources"
          title={c.hard ? c.str.title : 'No sources yet'}
          body={c.hard ? c.str.paragraph : 'Drop files here, paste a link, or pull in a past thread.'}
          action={{ label: c.hard ? c.str.label : 'Add a source', onClick: () => undefined }}
          secondary={c.hard ? c.str.url : undefined}
        />,
      ),
    error: (c) =>
      failedRead(
        c,
        'knowledge.unavailable',
        'Knowledge is not answering',
        'Check that it is running, then try again.',
      ),
    partial: (c) =>
      pad(
        <StaleNotice
          what={c.hard ? c.str.title : 'Sources'}
          error={
            new ApiCallError(
              503,
              apiError(c, 'knowledge.busy', 'Knowledge is busy', 'Try again in a moment.'),
            )
          }
          onRetry={() => undefined}
        />,
      ),
    cancelled: na('A retry is one click and finishes or fails; the kit has nothing to cancel.'),
    offline: (c) => {
      useConnection.setState({ everOnline: true, status: 'offline', since: Date.now() - 120_000 });
      return (
        <>
          <ConnectionBanner />
          {pad(
            <LoadFailed
              what={c.hard ? c.str.title : 'Sources'}
              error={new OfflineError('offline')}
              onRetry={() => undefined}
            />,
          )}
        </>
      );
    },
    private: na('The kit shows no notebook content; a private notebook only changes what is sent.'),
    noKey: (c) =>
      failedRead(
        c,
        'provider.no_key',
        'No key for Anthropic',
        'Add a key in Settings → Models, then try again.',
      ),
    overBudget: (c) =>
      failedRead(
        c,
        'budget.exhausted',
        'The monthly limit is reached',
        'Raise the limit in Settings → Models → Spend and limits.',
      ),
    modelUnavailable: (c) =>
      pad(
        <ErrorState
          error={apiError(
            c,
            'model.unavailable',
            'The model is not available',
            'Choose another model.',
            false,
          )}
        />,
      ),

    retryable: (c) =>
      pad(
        <ErrorState
          error={apiError(c, 'tool.failed', 'The search failed', 'Try again.')}
          onRetry={() => undefined}
        />,
      ),
    compact: (c) =>
      pad(
        <LoadFailed
          compact
          what={c.hard ? c.str.title : 'Sources'}
          error={
            new ApiCallError(
              500,
              apiError(c, 'knowledge.unavailable', 'Knowledge is not answering', 'Try again.'),
            )
          }
          onRetry={() => undefined}
        />,
      ),
  },
});
