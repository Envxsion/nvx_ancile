import { AncileError } from '@nvx/contracts';
import { describe, expect, it } from 'vitest';
import { classifyDbError, isDatabaseGone, setDatabasePort } from '../../src/db/damage';

// PG1: while the desktop app starts a dead Postgres again, a request that needs it says so in words.

const refused = (port: number) =>
  Object.assign(new Error(`connect ECONNREFUSED 127.0.0.1:${port}`), {
    code: 'ECONNREFUSED',
    syscall: 'connect',
    port,
  });

describe('a database that is not answering, in words (PG1)', () => {
  it('names the driver’s connection errors and Postgres’s shutdown codes', () => {
    for (const code of [
      'CONNECTION_CLOSED',
      'CONNECTION_DESTROYED',
      'CONNECTION_ENDED',
      'CONNECT_TIMEOUT',
      '57P01',
      '57P02',
      '57P03',
    ]) {
      const e = classifyDbError(Object.assign(new Error('x'), { code }));
      expect(e, code).toBeInstanceOf(AncileError);
      expect(e).toMatchObject({
        code: 'system.database_unreachable',
        status: 503,
        retryable: true,
        title: 'The database is not answering',
      });
    }
  });

  it('tells a refused connection to the database from a refused connection to anything else', () => {
    setDatabasePort('postgres://ancile:pw@127.0.0.1:17733/ancile');
    expect(isDatabaseGone(refused(17733))).toBe(true);
    expect(classifyDbError(refused(17733))?.code).toBe('system.database_unreachable');
    // Knowledge, the Controller or a web server being down is not the database.
    expect(isDatabaseGone(refused(17710))).toBe(false);
    expect(classifyDbError(refused(17710))).toBeNull();
    // Not a connect, not the database either.
    expect(isDatabaseGone(Object.assign(new Error('x'), { code: 'ECONNREFUSED', port: 17733 }))).toBe(false);
  });

  it('knows nothing of a refused connection until it is told the database’s port', () => {
    setDatabasePort('not a url');
    expect(isDatabaseGone(refused(5432))).toBe(false);
    setDatabasePort('postgres://u@localhost/db');
    expect(isDatabaseGone(refused(5432))).toBe(true);
  });

  it('keeps the words it already had for a full disk and a damaged page', () => {
    expect(classifyDbError(Object.assign(new Error('x'), { code: '53100' }))?.code).toBe('system.disk_full');
    expect(classifyDbError(Object.assign(new Error('x'), { code: 'XX001' }))?.code).toBe(
      'system.database_damaged',
    );
    expect(classifyDbError(new Error('a bug'))).toBeNull();
    expect(classifyDbError(Object.assign(new Error('x'), { code: '23505' }))).toBeNull();
  });

  it('says what to do, plainly', () => {
    const e = classifyDbError(Object.assign(new Error('x'), { code: 'CONNECTION_CLOSED' })) as AncileError;
    expect(e.hint).toContain('starts it again by itself');
    expect(e.hint).toContain('Settings, Health');
    expect(`${e.title} ${e.hint}`).not.toMatch(new RegExp(`[${String.fromCharCode(0x2013, 0x2014)}]`));
  });
});
