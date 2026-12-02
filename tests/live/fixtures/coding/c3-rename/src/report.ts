import { getUserRecord as byId, getUserRecordCount } from './users.ts';

export function summary(ids: string[]): string {
  const names = ids.map((id) => byId(id)?.name ?? '?');
  return `${names.join(', ')} of ${getUserRecordCount()} users`;
}
