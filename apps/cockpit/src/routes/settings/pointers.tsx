/**
 * ------------------------------------------------------------------
 *  Title    |  Settings controls that point or open
 *  Ref      |  ST1 §3 (spec ST1)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The few rows whose control is a button or a picker the
 *           |  rest of the app also has: the default model (the same
 *           |  picker as the composer's model chip, `m`, `/model` and the
 *           |  palette), "Run setup again", and the note about you
 *           |  that memory keeps in USER.md.
 *  How      |  Each reuses what exists: ModelMenu with the groups
 *           |  useModelGroups builds, chooseModel for the pick, and a
 *           |  plain link into Memory's files.
 * ------------------------------------------------------------------
 */

import { Button, buttonClass } from '@nvx/aperture';
import { Link, useNavigate } from '@tanstack/react-router';
import { useModelGroups } from '../../engines/api';
import { ModelMenu } from '../../engines/ModelMenu';
import { useModels } from '../../lib/data';
import { chooseModel } from '../../lib/models';
import { Icon } from '../../ui/Icon';

/** The model a new thread starts with: the one picker every other place opens. */
export function DefaultModelPicker({ value, onChange }: { value: unknown; onChange: (v: unknown) => void }) {
  const id = typeof value === 'string' && value ? value : null;
  const models = useModels().data ?? [];
  const groups = useModelGroups(undefined, id);
  const current = id ? models.find((m) => m.id === id) : undefined;
  return (
    <div className="st-pick">
      <ModelMenu
        label="Default model for new threads"
        groups={groups}
        onPick={(e) => {
          const m = models.find((x) => x.id === e.id);
          if (m) void chooseModel(m);
        }}
        trigger={
          <Button type="button" size="sm" className="st-pick__btn">
            <span>{current?.name ?? (id ? id : 'Chosen for you')}</span>
            <Icon name="chevronDown" size={13} />
          </Button>
        }
      />
      {id ? (
        <Button type="button" variant="link-quiet" onClick={() => onChange('')}>
          Let NVX Ancile choose
        </Button>
      ) : null}
    </div>
  );
}

/** Run set-up again: the steps open; nothing is changed until they are finished. */
export function RunSetupButton() {
  const navigate = useNavigate();
  return (
    <Button type="button" size="sm" onClick={() => void navigate({ to: '/setup' })}>
      Run setup again
    </Button>
  );
}

/** What you said about yourself at set-up is a note in USER.md: it is edited like any memory file. */
export function AboutYou() {
  return (
    <Link
      to="/settings/$group"
      params={{ group: 'knowledge' }}
      search={{ tab: 'files', file: 'USER.md' } as never}
      hash="memory"
      className={buttonClass({ size: 'sm' })}
    >
      Open USER.md
    </Link>
  );
}
