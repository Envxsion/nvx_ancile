/**
 * ------------------------------------------------------------------
 *  Title    |  Reading a page
 *  Ref      |  WB2 §3 (Reading pages, robots.txt) · SC6 · docs/search.md
 *  ID       |  core
 * ------------------------------------------------------------------
 *  Purpose  |  Evidence is the page, not the snippet: fetch a result's
 *           |  page and read its text, title, date and author, safely
 *           |  and politely, and say plainly when it cannot be read.
 *  How      |  Through the layer's transport (honest User-Agent, public
 *           |  addresses only, connected to the checked address, every
 *           |  redirect checked again, at most five). Before each hop
 *           |  of an automatic read, the site's robots.txt is asked; a
 *           |  page the person opened themselves is browsing and skips
 *           |  it, and the reply says so. Capped at 8 seconds and 2 MiB
 *           |  read (a page that declares more than 5 MiB is not read);
 *           |  HTML, XHTML and plain text only. Kept an hour, then
 *           |  revalidated by its ETag.
 *  Note     |  A page that needs scripts or a sign-in says so; the
 *           |  headless render is TODO(phase-5): V1. A bot check is
 *           |  never solved. The text is data from a stranger.
 * ------------------------------------------------------------------
 */

import { WEB_SEARCH_LIMITS, type WebPage } from '@nvx/contracts';
import type { SearchCache } from './cache';
import { extractPage } from './extract';
import { normaliseUrl, siteOf } from './merge';
import { ROBOTS_MAX_BYTES, ROBOTS_TTL_MS, type RobotsFile, robotsVerdict } from './robots';
import { decodeText, Refused, readBody, type SearchTransport } from './transport';

export const PAGE_LIMITS = {
  timeoutMs: 8_000,
  readBytes: 2 * 1024 * 1024,
  declaredMax: 5 * 1024 * 1024,
  ttlMs: 3_600_000,
  maxHops: 5,
} as const;

class RobotsSaidNo extends Error {}

/** A bot check or block page: never solved (WB2 §3). */
export const BOT_PAGE =
  /captcha|are you a robot|are you human|unusual traffic|verify you are human|cf-chl|challenge-platform|attention required|access denied|bot detection/i;

const HTML = /^(text\/html|application\/xhtml\+xml|text\/plain|application\/xml|text\/xml)\b/i;

const blank = (url: string, state: WebPage['state'], note: string): WebPage => ({
  url,
  final_url: url,
  state,
  title: null,
  text: '',
  published: null,
  author: null,
  site: siteOf(url),
  from: { title: 'none', published: 'none', author: 'none' },
  note,
  truncated: false,
  cached: false,
});

export class PageReader {
  constructor(
    private readonly deps: {
      transport: SearchTransport;
      cache: SearchCache;
      timeoutMs?: number;
    },
  ) {}

  /** The site's rules for automatic readers, fetched once a day. */
  private async robots(origin: string, signal: AbortSignal): Promise<RobotsFile> {
    const key = `robots:${origin}`;
    const hit = this.deps.cache.get<RobotsFile>(key);
    if (hit && !hit.stale) return hit.value;
    let file: RobotsFile;
    try {
      const { res } = await this.deps.transport.follow(
        `${origin}/robots.txt`,
        { signal, headers: { accept: 'text/plain' } },
        { maxHops: 5 },
      );
      if (res.ok) {
        const { bytes } = await readBody(res, ROBOTS_MAX_BYTES);
        file = { kind: 'text', text: bytes.toString('utf8') };
      } else if (res.status >= 400 && res.status < 500) {
        await res.body?.cancel().catch(() => undefined);
        file = { kind: 'allow_all' };
      } else {
        await res.body?.cancel().catch(() => undefined);
        file = { kind: 'disallow_all' };
      }
    } catch (e) {
      if (signal.aborted) throw e;
      // Unreachable (RFC 9309 §2.3.1.4): nothing may be read.
      file = { kind: 'disallow_all' };
    }
    this.deps.cache.set(key, file, ROBOTS_TTL_MS);
    return file;
  }

  async read(raw: string, opts: { opened: boolean; signal?: AbortSignal }): Promise<WebPage> {
    let url: string;
    try {
      url = this.deps.transport.check(raw).toString();
    } catch (e) {
      return blank(raw, 'refused', `${(e as Error).message}. Only public http and https pages are read.`);
    }
    const key = `page:${normaliseUrl(url)}`;
    const hit = this.deps.cache.get<WebPage>(key);
    if (hit && !hit.stale) return { ...hit.value, cached: true };
    const signal = AbortSignal.any([
      ...(opts.signal ? [opts.signal] : []),
      AbortSignal.timeout(this.deps.timeoutMs ?? PAGE_LIMITS.timeoutMs),
    ]);
    const openedNote = opts.opened
      ? 'You opened this page yourself: that is browsing, so robots.txt was not applied.'
      : null;
    try {
      const { res, url: finalUrl } = await this.deps.transport.follow(
        url,
        {
          signal,
          headers: {
            accept: 'text/html,application/xhtml+xml;q=0.9,text/plain;q=0.8',
            ...(hit?.etag && { 'if-none-match': hit.etag }),
          },
        },
        {
          maxHops: PAGE_LIMITS.maxHops,
          before: opts.opened
            ? undefined
            : async (u) => {
                if (!robotsVerdict(await this.robots(u.origin, signal), `${u.pathname}${u.search}`))
                  throw new RobotsSaidNo();
              },
        },
      );
      if (res.status === 304 && hit) {
        this.deps.cache.refresh(key, PAGE_LIMITS.ttlMs);
        return { ...hit.value, cached: true };
      }
      const fail = async (state: WebPage['state'], note: string) => {
        await res.body?.cancel().catch(() => undefined);
        return { ...blank(url, state, note), final_url: finalUrl };
      };
      if (!res.ok) {
        const peek =
          res.status === 403 || res.status === 503
            ? (await readBody(res, 64 * 1024)).bytes.toString('utf8')
            : '';
        if (BOT_PAGE.test(peek))
          return fail(
            'refused',
            'The site asked to prove a person is reading. NVX Ancile never solves those: open the page yourself.',
          );
        if (res.status === 401 || res.status === 402 || res.status === 403 || res.status === 407)
          return fail(
            'needs_sign_in',
            'This page needs you to sign in. Open it yourself; reading it in a signed-in browser comes later.',
          );
        if (res.status === 404 || res.status === 410)
          return fail('not_found', `This page is gone (${res.status}).`);
        if (res.status === 429) return fail('failed', 'The site asked us to slow down. Try again later.');
        return fail('failed', `The site answered ${res.status}.`);
      }
      const type = res.headers.get('content-type');
      if (type && !HTML.test(type))
        return fail(
          'not_html',
          /pdf/i.test(type)
            ? 'It is a PDF. Add it to a notebook as a source to read it.'
            : `It is not a web page (${type.split(';')[0]}).`,
        );
      if (Number(res.headers.get('content-length') ?? 0) > PAGE_LIMITS.declaredMax)
        return fail('too_large', 'This page is too large to read here. Open it yourself.');
      const { bytes, truncated: cut } = await readBody(res, PAGE_LIMITS.readBytes);
      const html = decodeText(bytes, type);
      const x = /^text\/plain/i.test(type ?? '')
        ? {
            title: null,
            text: html.trim(),
            published: null,
            author: null,
            from: { title: 'none', published: 'none', author: 'none' } as WebPage['from'],
            needsScript: false,
            needsSignIn: false,
          }
        : extractPage(html, finalUrl);
      const tooLong = x.text.length > WEB_SEARCH_LIMITS.pageChars;
      const state: WebPage['state'] = x.needsSignIn
        ? 'needs_sign_in'
        : x.needsScript
          ? 'needs_script'
          : 'read';
      const note =
        state === 'needs_script'
          ? 'This page needs scripts to show its text. Reading it in Ancile’s own browser comes later; open it yourself for now.'
          : state === 'needs_sign_in'
            ? 'This page needs you to sign in. Open it yourself.'
            : openedNote;
      const page: WebPage = {
        url,
        final_url: finalUrl,
        state,
        title: x.title,
        text: x.text.slice(0, WEB_SEARCH_LIMITS.pageChars),
        published: x.published,
        author: x.author,
        site: siteOf(finalUrl),
        from: x.from,
        note,
        truncated: cut || tooLong,
        cached: false,
      };
      // TODO(phase-5): V1 renders a page that needs scripts, read-only, and hands it back here.
      if (state === 'read') this.deps.cache.set(key, page, PAGE_LIMITS.ttlMs, res.headers.get('etag'));
      return page;
    } catch (e) {
      if (opts.signal?.aborted) throw e;
      if (e instanceof RobotsSaidNo)
        return blank(
          url,
          'robots',
          'This site’s robots.txt asks automatic readers not to read this page. Open it yourself instead.',
        );
      if (e instanceof Refused)
        return blank(url, 'refused', `${e.message}. Only public http and https pages are read.`);
      const timeout = (e as { name?: string })?.name === 'TimeoutError';
      return blank(
        url,
        'failed',
        timeout ? 'The site did not answer in 8 seconds.' : 'The site did not answer.',
      );
    }
  }
}
