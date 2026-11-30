/**
 * ------------------------------------------------------------------
 *  Title    |  The state of a schedule or memory card on screen
 *  Ref      |  roadmap DI1, GU1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Hold the card Core last answered, which press is on its
 *           |  way and what went wrong with the last one, so a second
 *           |  press does nothing while one is in flight and a failure
 *           |  says what to do.
 *  How      |  The card is read once (unless the story or the test put
 *           |  one in hand); every press returns the card as it now
 *           |  stands and replaces it. The guard is a ref, so two
 *           |  presses in the same frame still make one.
 * ------------------------------------------------------------------
 */

import type { LastingCard } from '@nvx/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type LastingClient, whyNot } from './api';

export interface Lasting {
  card: LastingCard | null;
  /** The press on its way ("create", "keep"...), or null. */
  busy: string | null;
  error: string | null;
  setCard(c: LastingCard): void;
  setError(e: string | null): void;
  /** Run one press: ignored while another is on its way; its result replaces the card when `apply` says so. */
  run<T>(name: string, fn: () => Promise<T>, apply?: (t: T) => void): Promise<void>;
}

export function useLasting(id: string, client: LastingClient): Lasting {
  const [card, setCard] = useState<LastingCard | null>(client.initial ?? null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const flying = useRef(false);

  useEffect(() => {
    if (client.initial) return;
    let live = true;
    client.card(id).then(
      (c) => live && setCard(c),
      (e: unknown) => live && setError(whyNot(e)),
    );
    return () => {
      live = false;
    };
  }, [id, client]);

  const run = useCallback(async <T>(name: string, fn: () => Promise<T>, apply?: (t: T) => void) => {
    if (flying.current) return;
    flying.current = true;
    setBusy(name);
    setError(null);
    try {
      const r = await fn();
      apply?.(r);
    } catch (e) {
      setError(whyNot(e));
    } finally {
      flying.current = false;
      setBusy(null);
    }
  }, []);

  return { card, busy, error, setCard, setError, run };
}
