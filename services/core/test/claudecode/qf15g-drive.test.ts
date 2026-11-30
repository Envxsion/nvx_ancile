/**
 * QF15g item 5: a Claude Code path with no drive on Windows is on the session folder's drive, as the file
 * tools' own paths are, so a deny rule written for the drive form catches it.
 */
import { describe, expect, it } from 'vitest';
import { mapTool } from '../../src/claudecode/permission-map';

const ctx = (cwd: string, platform: NodeJS.Platform) => ({
  cwd,
  notebookId: null,
  workspaceId: 'ws',
  platform,
});

describe('drive-less absolute paths on win32', () => {
  const cwd = 'C:\\Users\\me\\proj';
  it('a read, a write and an edit are given the working folder drive', () => {
    for (const tool of ['Read', 'Write', 'Edit'] as const) {
      const m = mapTool(tool, { file_path: '/Users/me/proj/excluded/x' }, ctx(cwd, 'win32'));
      expect(m.resource, tool).toBe('fs:/C:/Users/me/proj/excluded/x');
    }
  });
  it('a backslash form is read the same way', () => {
    const m = mapTool('Read', { file_path: '\\Users\\me\\proj\\excluded\\x' }, ctx(cwd, 'win32'));
    expect(m.resource).toBe('fs:/C:/Users/me/proj/excluded/x');
  });
  it('a path that already has a drive, and another platform are unchanged', () => {
    expect(mapTool('Read', { file_path: 'D:\\data\\x' }, ctx(cwd, 'win32')).resource).toBe('fs:/D:/data/x');
    expect(mapTool('Read', { file_path: '/Users/me/proj/x' }, ctx('/Users/me/proj', 'darwin')).resource).toBe(
      'fs:/Users/me/proj/x',
    );
  });
});
