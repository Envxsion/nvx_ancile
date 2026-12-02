import { api, log, sid, sql, when, world } from './seed-env';
import type { Ctx } from './seed-world';

const day = (d: Date) => d.toISOString().slice(0, 10);
const trailer = (key: string, extra: Record<string, string | number>) =>
  `<!-- ${[`m:${key}`, ...Object.entries(extra).map(([k, v]) => `${k}:${v}`), 'seed:1'].join(' ')} -->`;
const mkey = () => sid('m').slice(6, 18);

/** Put bullets under `## section`, creating the section if the file lacks it. */
function addToSection(content: string, section: string, bullets: string[]): string {
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(/\r?\n/);
  const at = lines.findIndex((l) => l.trim().toLowerCase() === `## ${section}`.toLowerCase());
  if (at < 0) {
    const trimmed = content.replace(/\s+$/, '');
    return `${trimmed}${eol}${eol}## ${section}${eol}${eol}${bullets.join(eol)}${eol}`;
  }
  let end = at + 1;
  while (end < lines.length && !/^#{1,6}\s/.test(lines[end] as string)) end++;
  let insert = end;
  while (insert > at + 1 && (lines[insert - 1] as string).trim() === '') insert--;
  const before = lines.slice(0, insert);
  if ((before.at(-1) ?? '').trim() !== '' && !(before.at(-1) as string).startsWith('- ')) before.push('');
  const after = lines.slice(insert);
  if (after.length && (after[0] as string).trim() !== '') after.unshift('');
  return [...before, ...bullets, ...after].join(eol);
}

async function putMemory(path: string, content: string, message: string): Promise<string> {
  const current = await api<{ content: string; version: string }>('GET', `/memory/files/${path}`).catch(
    () => null,
  );
  const res = await api<{ version: string }>('PUT', `/memory/files/${path}`, {
    content,
    base_sha: current?.version ?? null,
    message,
  });
  return res.version;
}

export async function seedMemory(ctx: Ctx): Promise<string> {
  console.log('Memory');
  const M = world.MEMORY;
  const src = (thread: string, k: string) => ctx.threads.get(thread)?.msgs.get(k) ?? 'manual';

  // USER.md: add to what is there; never replace it.
  const user = await api<{ content: string; version: string }>('GET', '/memory/files/USER.md');
  let content = user.content;
  const keys = new Map<string, string>();
  const sources = ['pricing:u1', 'quotes:u1', 'sizing:u1', 'opening:u1', 'scans:u2'];
  let i = 0;
  for (const [section, entries] of Object.entries(M.user)) {
    if (section === 'Superseded') continue;
    // Seeding twice must not say the same thing twice: a line already in the file is left alone.
    const fresh = entries.filter(([text]) => !content.includes(`- ${text} <!--`));
    const bullets = fresh.map(([text, conf, daysAgo, flag]) => {
      const key = mkey();
      if (flag === 'supersedes') keys.set('supersedes', key);
      const [th, mk] = (sources[i++ % sources.length] as string).split(':') as [string, string];
      return `- ${text} ${trailer(key, { conf: conf as number, src: src(th, mk), at: day(when(daysAgo as number, 12)) })}`;
    });
    content = addToSection(content, section, bullets);
  }
  for (const [text, daysAgo] of M.user.Superseded ?? []) {
    if (content.includes(`~~${text}~~`)) continue;
    const by = keys.get('supersedes') ?? mkey();
    content = addToSection(content, 'Superseded', [
      `- ~~${text}~~ ${trailer(mkey(), { superseded_by: by, at: day(when(daysAgo as number, 12)) })}`,
    ]);
  }
  const userVersion = await putMemory('USER.md', content, 'sample preferences');
  log('USER.md: preferences, writing, code, and one superseded belief');

  // One file per notebook, as capture would have built it.
  for (const [nbKey, sections] of Object.entries(M.projects)) {
    const nb = ctx.notebooks.get(nbKey);
    const def = world.NOTEBOOKS.find((n) => n.key === nbKey);
    if (!nb || !def) continue;
    const path = `PROJECTS/${nb.slug}.md`;
    const firstThread = world.THREADS.find((t) => t.notebook === nbKey);
    const from = firstThread ? src(firstThread.key, firstThread.messages[1]?.k ?? 'a1') : 'manual';
    const body = Object.entries(sections)
      .map(
        ([section, items]) =>
          `## ${section}\n\n${items
            .map(
              (text, j) =>
                `- ${text} ${trailer(mkey(), { conf: 0.85 + (j % 3) * 0.04, src: from, at: day(when(def.daysAgo - 3 - j, 12)) })}`,
            )
            .join('\n')}\n`,
      )
      .join('\n');
    const file = `---\ntype: projects\nscope: notebook\nnotebook: "${nb.id}"\ntitle: "${def.title}"\nupdated: "${day(new Date())}"\n---\n# ${def.title}\n\nGoals, decisions and findings from this notebook's threads, each linked to the message it came from.\n\n${body}\n## Superseded\n`;
    const existed = await api('GET', `/memory/files/${path}`).catch(() => null);
    await putMemory(path, file, `notebook memory for ${def.title}`);
    if (!existed) ctx.manifest.memory_created.push(path);
  }
  log(`${Object.keys(M.projects).length} notebook files in PROJECTS/`);

  for (const [path, f] of Object.entries(M.failures)) {
    const lessons = f.lessons.map(
      (l) => `- ${l} ${trailer(mkey(), { conf: 0.9, src: src('scans', 'a2'), at: day(when(6, 12)) })}`,
    );
    const file = `---\ntype: failures\nscope: retrieved\nupdated: "${day(new Date())}"\n---\n# ${f.title}\n\n${lessons.join('\n')}\n`;
    const existed = await api('GET', `/memory/files/${path}`).catch(() => null);
    await putMemory(path, file, `lesson: ${f.title.toLowerCase()}`);
    if (!existed) ctx.manifest.memory_created.push(path);
  }
  for (const [path, f] of Object.entries(M.models)) {
    const quirks = f.quirks.map(
      (q) => `- ${q} ${trailer(mkey(), { conf: 0.8, src: src('opening', 'a1b'), at: day(when(9, 23)) })}`,
    );
    const file = `---\ntype: models\nscope: model\nupdated: "${day(new Date())}"\n---\n# ${f.title}\n\n${quirks.join('\n')}\n`;
    const existed = await api('GET', `/memory/files/${path}`).catch(() => null);
    await putMemory(path, file, `model note: ${f.title}`);
    if (!existed) ctx.manifest.memory_created.push(path);
  }
  log('two lessons in FAILURES/ and a model note in MODELS/');

  // The inbox: two waiting (one from a document, so it can only ever be a
  // suggestion), plus the record of one kept automatically and one turned down.
  for (const p of world.PROPOSALS) {
    const target = p.target.replace('heat-pump-for-elm-grove', ctx.notebooks.get('heat')?.slug ?? 'heat');
    const th = ctx.threads.get(p.thread);
    const created = new Date(Date.now() - p.hoursAgo * 3_600_000);
    await sql`
      insert into core.memory_proposals (id, kind, target_path, op, patch, section, text, target_key, target_text,
        rationale, evidence, confidence, provenance, status, created_at)
      values (${sid('mpr')}, ${p.kind}, ${target}, 'add', ${p.text}, ${p.section}, ${p.text}, null, null, ${p.rationale},
        ${sql.json([{ thread_id: th?.id, message_id: th?.msgs.get(p.message) }] as never)}, ${p.confidence},
        ${p.provenance}, 'proposed', ${created})`;
  }
  const pricing = ctx.threads.get('pricing');
  await sql`
    insert into core.memory_proposals (id, kind, target_path, op, patch, section, text, rationale, evidence,
      confidence, provenance, status, commit_sha, created_at, decided_at)
    values (${sid('mpr')}, 'preference', 'USER.md', 'add', 'Prefers tables when comparing options side by side.',
      'Preferences', 'Prefers tables when comparing options side by side.',
      'You asked for a table twice when comparing options.',
      ${sql.json([{ thread_id: pricing?.id, message_id: pricing?.msgs.get('u1') }] as never)}, 0.92, 'user_message',
      'auto_applied', ${userVersion}, ${when(14, 12)}, ${when(14, 12)})`;
  await sql`
    insert into core.memory_proposals (id, kind, target_path, op, patch, section, text, rationale, evidence,
      confidence, provenance, status, created_at, decided_at)
    values (${sid('mpr')}, 'preference', 'USER.md', 'add', 'Wants every answer to end with a summary.',
      'Preferences', 'Wants every answer to end with a summary.',
      'You asked for a summary once, at the end of a long thread.',
      ${sql.json([{ thread_id: pricing?.id, message_id: pricing?.msgs.get('u3') }] as never)}, 0.55, 'user_message',
      'rejected', ${when(8, 12)}, ${when(8, 13)})`;
  log('the inbox: two suggestions waiting, one from a document');
  return userVersion;
}

/** What each answer was given from memory, as Core reports it for that path. */
export async function stampMemoryPacks(ctx: Ctx): Promise<void> {
  for (const t of world.THREADS) {
    const th = ctx.threads.get(t.key);
    if (!th) continue;
    for (const m of t.messages.filter((x) => x.role === 'assistant')) {
      const msgId = th.msgs.get(m.k) as string;
      const pack = await api<{ files: unknown[]; tokens: number; truncated: number }>(
        'GET',
        `/memory/preview?thread=${th.id}&head=${th.msgs.get(m.p ?? '') ?? msgId}`,
      ).catch(() => null);
      if (!pack?.files?.length) continue;
      await sql`
        update core.messages set provenance = provenance || ${sql.json({
          memory: { files: pack.files, tokens: pack.tokens, truncated: pack.truncated },
        } as never)}
        where id = ${msgId}`;
    }
  }
  log('every answer records the memory it was given');
}
