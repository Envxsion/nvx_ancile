/**
 * ------------------------------------------------------------------
 *  Title    |  JSON Pointer reads and writes on a surface's data model
 *  Ref      |  roadmap DI1, GU1 · A2UI 1.0 data model (conformance/core/data_model.yaml)
 *  ID       |  contracts
 * ------------------------------------------------------------------
 *  Purpose  |  The one way a path like `/options/1/id` is read and
 *           |  written in a surface's data model, in Core's adapter
 *           |  and in the Cockpit's processor, so both agree with
 *           |  A2UI's own conformance cases.
 *  How      |  Pure functions. A path's empty segments are ignored
 *           |  (`/a//b` is `/a/b`, a trailing slash is nothing). A
 *           |  write creates what is missing: a list when the next
 *           |  segment is a number, an object otherwise. A delete of
 *           |  something that is not there changes nothing. Only a
 *           |  value's own keys are read, so a key named `toString`
 *           |  is a key and not a method. Writes return a new model
 *           |  and never change the one given.
 * ------------------------------------------------------------------
 */

const parts = (path: string): string[] =>
  path
    .split('/')
    .filter((s) => s !== '')
    .map((k) => k.replace(/~1/g, '/').replace(/~0/g, '~'));

const own = (o: object, k: string): boolean => Object.hasOwn(o, k);
const isIndex = (k: string) => /^(0|[1-9]\d*)$/.test(k);

/** Read a JSON Pointer (RFC 6901) in a data model. Undefined when it leads nowhere. */
export function readPointer(model: unknown, path: string): unknown {
  let at: unknown = model;
  for (const key of parts(path)) {
    if (at === null || typeof at !== 'object' || !own(at, key)) return undefined;
    at = (at as Record<string, unknown>)[key];
  }
  return at;
}

const container = (next: string | undefined): unknown => (next !== undefined && isIndex(next) ? [] : {});

/** Write a value at a JSON Pointer, returning a new model. `null` removes the key (a no-op when it is not there). */
export function writePointer<T>(model: T, path: string, value: unknown): T {
  const keys = parts(path);
  if (keys.length === 0) return (value === null || value === undefined ? {} : value) as T;
  if (value === null && readPointer(model, path) === undefined) return model;
  const go = (node: unknown, i: number): unknown => {
    const key = keys[i] as string;
    const base = node !== null && typeof node === 'object' ? node : container(key);
    const copy = (Array.isArray(base) ? [...base] : { ...(base as object) }) as Record<string, unknown>;
    if (i === keys.length - 1) {
      if (value === null) {
        if (Array.isArray(copy)) (copy as unknown[]).splice(Number(key), 1);
        else delete copy[key];
      } else copy[key] = value;
    } else {
      const child = own(copy, key) ? copy[key] : undefined;
      copy[key] = go(child ?? container(keys[i + 1]), i + 1);
    }
    return copy;
  };
  return go(model, 0) as T;
}
