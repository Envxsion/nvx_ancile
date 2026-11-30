// 25 Nov: a port held by a child of a dead process (Windows names the dead parent as the listener).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { orphanHolders } from '../runtime.mjs';

const PY = 'C:\\Users\\me\\AppData\\Roaming\\uv\\python\\cpython-3.12.11\\python.exe';

test('the multiprocessing child of the dead listener is ours to stop', () => {
  const kids = [
    {
      pid: 34900,
      cmd: `"${PY}" "-c" "from multiprocessing.spawn import spawn_main; spawn_main(parent_pid=78124, pipe_handle=996)" "--multiprocessing-fork"`,
    },
  ];
  assert.deepEqual(orphanHolders(78124, kids), [34900]);
});

test('a service of ours left under the dead listener is stopped too', () => {
  const kids = [{ pid: 11, cmd: 'python -m uvicorn ancile_knowledge.main:app --port 7710' }];
  assert.deepEqual(orphanHolders(5, kids), [11]);
});

test('anything else, or a child naming another parent, is left alone', () => {
  const kids = [
    { pid: 1, cmd: 'C:\\Windows\\System32\\conhost.exe 0x4' },
    { pid: 2, cmd: '' },
    {
      pid: 3,
      cmd: `"${PY}" -c "from multiprocessing.spawn import spawn_main; spawn_main(parent_pid=999, pipe_handle=1)"`,
    },
    { pid: 4, cmd: `"${PY}" -c "spawn_main(parent_pid=781240, pipe_handle=1)"` },
  ];
  assert.deepEqual(orphanHolders(78124, kids), []);
});
