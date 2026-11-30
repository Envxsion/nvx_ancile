/**
 * ------------------------------------------------------------------
 *  Title    |  Coming up: the call
 *  Ref      |  apps/cockpit/src/schedule/ComingUp.tsx · SD1
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  Ask Core what is coming up in the next 24 hours.
 *  How      |  An answer that is not the list is an error, not a blank
 *           |  screen. Kept apart from keys.ts so the first load does
 *           |  not carry the schema.
 * ------------------------------------------------------------------
 */

import { ComingUp } from '@nvx/contracts';
import { api } from '../lib/api';

export const fetchComingUp = () => api.get<unknown>('/schedule/coming-up').then((d) => ComingUp.parse(d));
