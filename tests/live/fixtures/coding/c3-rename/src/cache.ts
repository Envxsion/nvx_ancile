import { getUserRecord, type UserRecord } from './users.ts';

const seen = new Map<string, UserRecord>();

/**
 * The first read goes to {@link getUserRecord}; later reads come from here.
 */
export function cachedUser(id: string): UserRecord | undefined {
  const hit = seen.get(id);
  if (hit) return hit;
  const fresh = getUserRecord(id);
  if (fresh) seen.set(id, fresh);
  return fresh;
}
