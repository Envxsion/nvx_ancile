export interface UserRecord {
  id: string;
  name: string;
  active: boolean;
}

const table = new Map<string, UserRecord>([
  ['u1', { id: 'u1', name: 'first user', active: true }],
  ['u2', { id: 'u2', name: 'second user', active: false }],
]);

/** Look up one user. Returns undefined for an id nobody has. */
export function getUserRecord(id: string): UserRecord | undefined {
  return table.get(id);
}

/** How many user records exist. A different thing from getUserRecord: it takes no id. */
export function getUserRecordCount(): number {
  return table.size;
}
