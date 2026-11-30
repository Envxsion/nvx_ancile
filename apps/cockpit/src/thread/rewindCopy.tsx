/**
 * ------------------------------------------------------------------
 *  Title    |  The words of "Rewind files to here"
 *  Ref      |  spec SB16 (item 2)
 *  ID       |  cockpit
 * ------------------------------------------------------------------
 *  Purpose  |  The confirmation names the files that go back, so
 *           |  nothing moves that the person has not seen.
 *  How      |  Pure: takes the file list Claude Code gave for its
 *           |  dry run and returns the Confirm copy. Long lists show
 *           |  the first few and count the rest.
 *  Note     |  Only the files move; the conversation stays.
 * ------------------------------------------------------------------
 */

import type { ConfirmCopy } from '../ui/Confirm';

const SHOWN = 8;

export function rewindCopy(files: readonly string[]): ConfirmCopy {
  const shown = files.slice(0, SHOWN);
  return {
    title:
      files.length === 1
        ? 'Put one file back to this prompt?'
        : `Put ${files.length} files back to this prompt?`,
    body: (
      <>
        <span>They go back to how they were when you sent it. The conversation stays as it is.</span>
        <ul className="rewind-files">
          {shown.map((f) => (
            <li key={f}>{f}</li>
          ))}
          {files.length > shown.length ? <li>and {files.length - shown.length} more</li> : null}
        </ul>
      </>
    ),
    action: 'Rewind files',
  };
}
