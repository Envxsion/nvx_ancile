/**
 * ------------------------------------------------------------------
 *  Title    |  Skills: review what NVX Ancile learned to do
 *  Ref      |  M13a · DESIGN.md §6.5 · spec M13a
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  When the same kind of work has gone well twice, NVX
 *           |  Ancile proposes a skill: steps, the tools used and how
 *           |  to tell it worked, with the runs it came from. Nothing
 *           |  reaches an agent until you publish it. A published
 *           |  skill an agent finds out of date can be patched, and
 *           |  you see the change as a diff before it applies.
 *  How      |  Memory › Skills. Three groups: waiting for your review,
 *           |  published, and (folded away) turned down. A proposed
 *           |  skill offers Publish, Edit and Reject; a published one
 *           |  Edit and Stop offering. A change an agent suggests is
 *           |  shown under its skill as the lines that go and the lines
 *           |  that come, with Apply change and Reject change; Apply
 *           |  names the revision you were reading, so Core refuses if
 *           |  the skill moved on. A skill you edit is marked and no
 *           |  agent's patch touches it again.
 *  Note     |  Quiet by default: the heading of an empty page says what
 *           |  to do, and the long explanations live in the tooltip of
 *           |  the badges, not on the card.
 * ------------------------------------------------------------------
 */

import { Button, Input, TextArea } from '@nvx/aperture';
import type { Skill, SkillPatch } from '@nvx/contracts';
import { useState } from 'react';
import { useNotebooks } from '../lib/data';
import { relative } from '../lib/format';
import { DiffView } from '../memory/DiffView';
import { lineDiff } from '../memory/linediff';
import { Icon } from '../ui/Icon';
import { LoadFailed } from '../ui/LoadFailed';
import { EmptyState, Skeleton } from '../ui/primitives';
import {
  applySkillPatch,
  editSkill,
  fromLines,
  fromList,
  lines,
  publishSkill,
  refusal,
  rejectSkill,
  rejectSkillPatch,
  useSkillDetail,
  useSkills,
} from './api';

/** The skill's text with one patch applied, for the diff. Falls back to the passages alone. */
export function patchedText(text: string, p: Pick<SkillPatch, 'old' | 'new'>): string | null {
  const at = text.indexOf(p.old);
  return at < 0 ? null : text.slice(0, at) + p.new + text.slice(at + p.old.length);
}

function PatchView({ skill, patch, text }: { skill: Skill; patch: SkillPatch; text: string }) {
  const [busy, setBusy] = useState<'apply' | 'reject' | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const after = patchedText(text, patch);
  const rows = after
    ? lineDiff(text, after, 1)
    : [
        ...patch.old.split('\n').map((t) => ({ kind: 'del' as const, text: t })),
        ...patch.new.split('\n').map((t) => ({ kind: 'add' as const, text: t })),
      ];
  const go = async (what: 'apply' | 'reject') => {
    setBusy(what);
    setSaid(null);
    try {
      if (what === 'apply') await applySkillPatch(skill.id, patch.id, skill.rev);
      else await rejectSkillPatch(skill.id, patch.id);
    } catch (e) {
      setSaid(refusal(e));
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="sk-patch" data-testid="skill-patch">
      <p className="sk-patch__head">
        <Icon name="edit" size={12} />
        An agent suggests a change
        <time className="mute" dateTime={patch.created_at}>
          {relative(patch.created_at)}
        </time>
      </p>
      <DiffView rows={rows} label="What the change does to the skill" numbered={false} />
      {patch.cleaned ? (
        <p className="mute sk-patch__note">
          Something that looked like a secret was masked in the new words.
        </p>
      ) : null}
      {said ? (
        <p className="sk-said" role="alert">
          {said}
        </p>
      ) : null}
      <div className="sk-actions">
        <Button
          type="button"
          variant="quiet"
          size="sm"
          disabled={busy !== null}
          data-busy={busy === 'reject' || undefined}
          onClick={() => void go('reject')}
        >
          Reject change
        </Button>
        <Button
          type="button"
          variant="primary"
          size="sm"
          disabled={busy !== null}
          data-busy={busy === 'apply' || undefined}
          onClick={() => void go('apply')}
        >
          Apply change
        </Button>
      </div>
    </div>
  );
}

function Patches({ skill }: { skill: Skill }) {
  const d = useSkillDetail(skill.id, skill.pending_patches > 0);
  if (!d.data) return null;
  const waiting = d.data.patches.filter((p) => p.state === 'pending');
  return (
    <>
      {waiting.map((p) => (
        <PatchView key={p.id} skill={d.data.skill} patch={p} text={d.data.text} />
      ))}
    </>
  );
}

function EditForm({ skill, onDone }: { skill: Skill; onDone: () => void }) {
  const [name, setName] = useState(skill.name);
  const [steps, setSteps] = useState(lines(skill.steps));
  const [tools, setTools] = useState(skill.tools.join(', '));
  const [checks, setChecks] = useState(lines(skill.checks));
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);
  const body = { steps: fromLines(steps), tools: fromList(tools), checks: fromLines(checks) };
  const ok = name.trim().length > 0 && body.steps.length > 0;
  const save = async () => {
    setBusy(true);
    setSaid(null);
    try {
      await editSkill(skill.id, { name: name.trim(), ...body });
      onDone();
    } catch (e) {
      setSaid(refusal(e));
      setBusy(false);
    }
  };
  return (
    <form
      className="sk-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (ok) void save();
      }}
    >
      <label className="sk-field">
        <span>Name</span>
        <Input value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="sk-field">
        <span>Steps, one on each line</span>
        <TextArea value={steps} rows={4} onChange={(e) => setSteps(e.target.value)} />
      </label>
      <label className="sk-field">
        <span>Tools, separated by commas</span>
        <Input value={tools} onChange={(e) => setTools(e.target.value)} />
      </label>
      <label className="sk-field">
        <span>Checks, one on each line</span>
        <TextArea value={checks} rows={2} onChange={(e) => setChecks(e.target.value)} />
      </label>
      {said ? (
        <p className="sk-said" role="alert">
          {said}
        </p>
      ) : null}
      <div className="sk-actions">
        <Button type="button" variant="quiet" size="sm" disabled={busy} onClick={onDone}>
          Cancel
        </Button>
        <Button
          type="submit"
          variant="primary"
          size="sm"
          disabled={!ok || busy}
          data-busy={busy || undefined}
        >
          Save changes
        </Button>
      </div>
    </form>
  );
}

function SkillCard({ skill, notebook }: { skill: Skill; notebook: string }) {
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const act = async (what: 'publish' | 'reject') => {
    setBusy(what);
    setSaid(null);
    try {
      if (what === 'publish') await publishSkill(skill.id);
      else await rejectSkill(skill.id);
    } catch (e) {
      setSaid(refusal(e));
    } finally {
      setBusy(null);
    }
  };
  const proposed = skill.state === 'proposed';
  const published = skill.state === 'published';
  return (
    <li className="mem-card sk-card" data-state={skill.state} aria-label={`${skill.name}, ${skill.state}`}>
      <header className="mem-card__head">
        <span className="mem-card__kind">
          {proposed ? 'Proposed' : published ? 'Published' : 'Turned down'}
          {skill.edited ? (
            <span
              className="sk-badge"
              title="You changed its words, so an agent's suggested change never touches it"
            >
              Edited by you
            </span>
          ) : null}
        </span>
        <span className="mem-card__where">
          <Icon name="notebook" size={12} />
          {notebook}
        </span>
        <time className="mute" dateTime={skill.created_at}>
          {relative(skill.created_at)}
        </time>
      </header>

      {editing ? (
        <EditForm skill={skill} onDone={() => setEditing(false)} />
      ) : (
        <>
          <h3 className="sk-name">{skill.name}</h3>
          <ol className="sk-steps">
            {skill.steps.map((s, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: steps are an ordered list and may repeat
              <li key={i}>{s}</li>
            ))}
          </ol>
          {skill.tools.length ? (
            <ul className="sk-tools" aria-label="Tools it uses">
              {skill.tools.map((t) => (
                <li key={t}>
                  <code>{t}</code>
                </li>
              ))}
            </ul>
          ) : null}
          {skill.checks.length ? (
            <ul className="sk-checks" aria-label="How to tell it worked">
              {skill.checks.map((c, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: checks are a short ordered list
                <li key={i}>{c}</li>
              ))}
            </ul>
          ) : null}
          <p className="mute sk-from">
            From {skill.runs.length} {skill.runs.length === 1 ? 'run' : 'runs'}
            {proposed ? '. No agent can use it until you publish it.' : null}
          </p>
        </>
      )}

      {said ? (
        <p className="sk-said" role="alert">
          {said}
        </p>
      ) : null}

      {published && !editing ? <Patches skill={skill} /> : null}

      {!editing && skill.state !== 'rejected' ? (
        <footer className="sk-actions">
          <Button
            type="button"
            variant="quiet"
            size="sm"
            disabled={busy !== null}
            data-busy={busy === 'reject' || undefined}
            onClick={() => void act('reject')}
          >
            {proposed ? 'Reject' : 'Stop offering'}
          </Button>
          <Button type="button" size="sm" disabled={busy !== null} onClick={() => setEditing(true)}>
            Edit
          </Button>
          {proposed ? (
            <Button
              type="button"
              variant="primary"
              size="sm"
              disabled={busy !== null}
              data-busy={busy === 'publish' || undefined}
              onClick={() => void act('publish')}
            >
              Publish
            </Button>
          ) : null}
        </footer>
      ) : null}
    </li>
  );
}

export function Skills() {
  const q = useSkills();
  const nbs = useNotebooks();
  const name = (id: string) => nbs.data?.find((n) => n.id === id)?.title ?? 'A notebook';

  if (q.isLoading)
    return (
      <div className="sk" aria-busy="true">
        <Skeleton lines={4} label="Loading skills" />
      </div>
    );
  if (q.isError) return <LoadFailed error={q.error} what="Skills" onRetry={() => q.refetch()} />;

  const all = q.data?.skills ?? [];
  const waiting = all.filter((s) => s.state === 'proposed');
  const published = all.filter((s) => s.state === 'published');
  const rejected = all.filter((s) => s.state === 'rejected');

  if (!all.length)
    return (
      <EmptyState
        icon="sparkle"
        title="No skills yet"
        body="When the same kind of work goes well twice and you say so, NVX Ancile proposes a skill here for you to review. Choose “This worked well” in an answer's menu."
      />
    );

  const list = (xs: Skill[]) => (
    <ul className="sk-list">
      {xs.map((s) => (
        <SkillCard key={s.id} skill={s} notebook={name(s.notebook_id)} />
      ))}
    </ul>
  );

  return (
    <div className="sk">
      {waiting.length ? (
        <section aria-label="Waiting for your review">
          <h2 className="sk-h">Waiting for your review</h2>
          {list(waiting)}
        </section>
      ) : null}
      {published.length ? (
        <section aria-label="Published">
          <h2 className="sk-h">Published</h2>
          {list(published)}
        </section>
      ) : null}
      {rejected.length ? (
        <details className="sk-folded">
          <summary>Turned down ({rejected.length})</summary>
          {list(rejected)}
        </details>
      ) : null}
    </div>
  );
}
