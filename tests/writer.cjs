'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Activity } = require('../src/activity');

test('Windows detects a writer holding a byte-range lock on an empty file', { skip: process.platform !== 'win32', timeout: 15000 }, async () => {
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
  const timer = setTimeout(() => child.kill(), 10000);
  try {
    const ready = await Promise.race([once(child.stdout, 'data').then(([data]) => data.toString().trim()), exit.then(() => 'exited')]);
    assert.equal(ready, 'locked');
    assert.equal(history.writer(id), 'present');
    child.stdin.end('\n');
    await exit;
    assert.equal(history.writer(id), 'gone');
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
