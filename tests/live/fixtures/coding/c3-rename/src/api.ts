import { getUserRecord, type UserRecord } from './users.ts';

export function describeUser(id: string): string {
  const user = getUserRecord(id);
  return user ? `${user.name} (${user.active ? 'active' : 'inactive'})` : 'unknown user';
}

export function isActive(id: string): boolean {
  return getUserRecord(id)?.active ?? false;
}

export function pickName(user: UserRecord | undefined): string {
  return user?.name ?? '';
}
