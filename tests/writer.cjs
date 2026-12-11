'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { promisify } = require('node:util');
const execFile = promisify(require('node:child_process').execFile);
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Activity } = require('../src/activity');

test('Windows distinguishes a local writer from the same lock seen by a different host', { skip: process.platform !== 'win32', timeout: 150000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-chats-writer-'));
  const locks = path.join(dir, 'thread-writer-locks');
  const id = randomUUID(), file = path.join(locks, id + '.lock');
  fs.mkdirSync(locks);
  fs.writeFileSync(file, '');
  const history = new Activity(dir);
  const script = [
    "$ErrorActionPreference='Stop'",
    "$f=[IO.File]::Open($env:WORKSPACE_CHATS_TEST_LOCK,'Open','ReadWrite','ReadWrite')",
    "try { $f.Lock(0,1); [Console]::WriteLine('locked'); [Console]::Out.Flush(); [void][Console]::ReadLine() } finally { $f.Dispose() }",
  ].join('\n');
  const child = spawn('powershell.exe', ['-NoProfile', '-Command', script], {
    env: { ...process.env, WORKSPACE_CHATS_TEST_LOCK: file }, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
  });
  const exit = once(child, 'exit');
  const timer = setTimeout(() => child.kill(), 140000);
  try {
    const ready = await Promise.race([once(child.stdout, 'data').then(([data]) => data.toString().trim()), exit.then(() => 'exited')]);
    assert.equal(ready, 'locked');
    assert.equal(history.writer(id), 'present');
    const owner = (await history.writerOwners([{ id }], new Set([id])))[id];
    assert.equal(owner?.pid, child.pid, `Expected writer PID ${child.pid}; ${history.lockOwners.diagnostic}; lock=${history.writer(id)}`);
    assert.equal(owner.local, true);
    assert.deepEqual(await history.externalWriters([{ id }], new Set([id])), {});
    // A sibling process sees this writer outside its own host tree.
    const probe = `(async () => {
      const [modulePath, dir, id] = process.argv.slice(1);
      const history = new (require(modulePath).Activity)(dir);
      try { console.log(JSON.stringify(await history.externalWriters([{ id }], new Set([id])))); }
      finally { history.close(); }
    })().catch(() => { process.exitCode = 1; });`;
    const { stdout } = await execFile(process.execPath, ['-e', probe, require.resolve('../src/activity'), dir, id], { windowsHide: true });
    assert.equal(JSON.parse(stdout)[id]?.pid, child.pid);
    child.stdin.end('\n');
    await exit;
    assert.equal(history.writer(id), 'gone');
    assert.deepEqual(await history.externalWriters([{ id }], new Set([id])), {});
    assert.equal(history.writer(randomUUID()), 'gone');
  } finally {
    clearTimeout(timer);
    if (child.exitCode === null) child.kill();
    await exit;
    history.close();
    fs.unlinkSync(file);
    fs.rmdirSync(locks);
    fs.rmdirSync(dir);
  }
});
