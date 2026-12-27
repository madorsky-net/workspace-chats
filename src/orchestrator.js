'use strict';

const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { createHmac, randomBytes } = require('node:crypto');
const { fingerprint } = require('./dashboard/identity');
const { bridgeTarget } = require('./bridge');

const origin = 'http://127.0.0.1:47631';
const bus = path.join(os.homedir(), '.session-deck');

function editorExecutable(appRoot) {
  if (process.platform !== 'darwin') return process.execPath;
  // The extension host on macOS runs in a helper bundle. Start the main app.
  const dir = path.resolve(appRoot, '../../MacOS');
  const entries = fs.readdirSync(dir).filter(name => !name.startsWith('.'));
  if (entries.length !== 1) throw new Error('Cannot locate the VS Code application.');
  return path.join(dir, entries[0]);
}

function options(vscode, context) {
  const appRoot = vscode.env.appRoot;
  const extension = id => vscode.extensions.getExtension(id)?.extensionPath;
  const user = path.resolve(context.globalStorageUri.fsPath, '../..');
  // A named profile stores its memento below User/profiles/<id>.
  const base = path.basename(path.dirname(user)) === 'profiles' ? path.resolve(user, '../..') : user;
  const canonical = dir => fs.realpathSync.native(dir);
  const editorArgs = ['--user-data-dir', canonical(path.dirname(base))];
  if (/^madorsky-net\.workspace-chats-/.test(path.basename(context.extensionPath)))
    editorArgs.push('--extensions-dir', canonical(path.dirname(context.extensionPath)));
  return { user, editorArgs, bus, port: 47631, appRoot, editor: editorExecutable(appRoot), scheme: vscode.env.uriScheme,
    codex: extension('openai.chatgpt'), claude: extension('anthropic.claude-code') };
}

// Use the editor's bundled runtime. Never take an executable or flags from a
// workspace, a webview or an HTTP request. The child outlives the editor.
function start(config, environment = process.env) {
  return new Promise((resolve, reject) => {
    const env = Object.fromEntries(Object.entries(environment).filter(([name]) =>
      !/^(VSCODE_|ELECTRON_|NODE_|ANTHROPIC_|OPENAI_|CODEX_API_KEY|CLAUDE_CODE_)/i.test(name)));
    env.ELECTRON_RUN_AS_NODE = '1';
    const child = spawn(config.editor, [path.join(__dirname, 'dashboard/server.js'),
      Buffer.from(JSON.stringify(config)).toString('base64')], {
      env, cwd: os.homedir(), shell: false, windowsHide: true, detached: true, stdio: 'ignore',
    });
    child.once('error', () => reject(new Error('Could not start Workspace Chat Orchestrator.')));
    let failed = false;
    child.once('exit', code => { failed = code !== 0; });
    child.once('spawn', () => { child.unref(); resolve({ get failed() { return failed; } }); });
  });
}

function key(dir) {
  try {
    const token = fs.readFileSync(path.join(dir, 'server.key'), 'utf8');
    if (/^[a-f0-9]{48}$/.test(token)) return token;
  } catch {}
}

// Verify the server owns this user's private key before opening the browser.
function probe(dir = bus, address = origin, config) {
  return new Promise(resolve => {
    const nonce = randomBytes(16).toString('hex');
    const req = http.get(address + '/health', { agent: false, headers: { 'X-Challenge': nonce } }, response => {
      const token = key(dir);
      const proof = token && createHmac('sha256', token).update(nonce).digest('hex');
      const verified = response.statusCode === 204 && proof && response.headers['x-proof'] === proof;
      const current = !config || response.headers['x-build'] === fingerprint(config);
      resolve(!verified ? 'occupied' : current ? 'ready' : 'stale');
      response.destroy();
    });
    req.once('error', error => resolve(error.code === 'ECONNREFUSED' ? 'offline' : 'unresponsive'));
    const timer = setTimeout(() => req.destroy(), 1500);
    req.once('close', () => clearTimeout(timer));
  });
}

async function stop(dir = bus, address = origin) {
  const result = await probe(dir, address);
  if (result === 'offline') return;
  if (result !== 'ready') throw new Error('Could not verify the local Orchestrator.');
  const response = await fetch(address + '/api/stop', { method: 'POST', redirect: 'error',
    headers: { Origin: address, 'X-Deck': key(dir) }, body: '{}', signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error('Could not stop the local Orchestrator.');
}

async function launch({ enabled, open, check = probe, run, wait = delay, shutdown = stop }) {
  if (!enabled()) return;
  let status = await check();
  if (status === 'stale' && enabled()) {
    await shutdown();
    status = 'offline';
  }
  if (status === 'offline' && enabled()) {
    const child = await run();
    for (let i = 0; i < 50 && enabled(); i++) {
      await wait(200);
      status = await check();
      if (status === 'ready' || status === 'occupied') break;
      if (child?.failed) throw new Error('Workspace Chat Orchestrator exited during startup. Check the VS Code installation.');
    }
  }
  if (!enabled()) return;
  if (status === 'unresponsive') throw new Error('The service on port 47631 is not responding.');
  if (status === 'occupied') throw new Error('Another service is using port 47631. Stop the old companion or other service and retry.');
  if (status !== 'ready') throw new Error('Workspace Chat Orchestrator did not start.');
  if (!await open(origin)) throw new Error('Could not open Workspace Chat Orchestrator in the default browser.');
}

let opening;
function openOrchestrator(vscode, context) {
  const config = options(vscode, context);
  opening ??= launch({
    enabled: () => !!bridgeTarget(vscode),
    check: () => probe(bus, origin, config),
    run: () => start(config),
    open: url => vscode.env.openExternal(vscode.Uri.parse(url + '/#' + key(bus))),
  }).finally(() => { opening = undefined; });
  return opening;
}

module.exports = { openOrchestrator, launch, start, probe, options, stop };
