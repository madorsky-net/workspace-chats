'use strict';

const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { createInterface } = require('node:readline');

// An unsigned-in official editor can open a tab without resuming its thread.
// Hold a real Codex writer under this extension host to exercise that lifecycle.
async function resumeFixtureThread(executable, fixture, threadId, firstMessage) {
  if (!fixture.ids.includes(threadId) || process.env.CODEX_HOME !== fixture.home) throw new Error('Expected a disposable chat');
  const child = spawn(executable, ['app-server', '--listen', 'stdio://'], {
    cwd: fixture.dir, windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let nextId = 0;
  async function request(method, params) {
    const id = ++nextId;
    child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
    for (;;) {
      const { done, value } = await lines.next();
      if (done) throw new Error('Fixture writer disconnected');
      const message = JSON.parse(value);
      if (message.id !== id) continue;
      if (message.error) throw new Error('Fixture writer failed to ' + method);
      return message.result;
    }
  }
  const exit = once(child, 'exit');
  const close = () => { if (!child.stdin.writableEnded) child.stdin.end(); return exit; };
  const timer = setTimeout(() => child.kill(), 30000);
  try {
    await request('initialize', { clientInfo: { name: 'archive_fixture', version: '1.0' } });
    child.stdin.write('{"method":"initialized"}\n');
    await request('thread/resume', { threadId });
    if (firstMessage) {
      const { turn } = await request('turn/start', {
        threadId, input: [{ type: 'text', text: firstMessage, text_elements: [] }],
      });
      return async () => {
        const deadline = setTimeout(() => child.kill(), 5000);
        try { await request('turn/interrupt', { threadId, turnId: turn.id }); }
        finally { await close(); clearTimeout(deadline); }
      };
    }
    return close;
  } catch (error) {
    await close();
    throw error;
  } finally { clearTimeout(timer); }
}

module.exports = { resumeFixtureThread };
