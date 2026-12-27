'use strict';

const http = require('node:http');
const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { bridgeTarget } = require('./bridge');

const origin = 'http://127.0.0.1:47631';

// Only probe the fixed loopback endpoint. Never follow a redirect or use
// any URL, executable, arguments or paths from the webview or workspace.
function probe() {
  return new Promise(resolve => {
    const req = http.get(origin + '/health', { agent: false }, response => {
      resolve(response.statusCode === 204 && response.headers['x-workspace-chat-orchestrator'] === '1'
        ? 'ready' : 'occupied');
      response.destroy();
    });
    req.once('error', error => resolve(error.code === 'ECONNREFUSED' ? 'offline' : 'unresponsive'));
    const timer = setTimeout(() => req.destroy(new Error('Timeout')), 1200);
    req.once('close', () => clearTimeout(timer));
  });
}

function start() {
  const home = os.homedir();
  const cwd = path.join(home, '.session-deck', 'orchestrator');
  const script = path.join(cwd, 'deck.py');
  if (!fs.existsSync(script)) throw new Error('Install Workspace Chat Orchestrator for this Windows user before opening it.');
  const python = [
    path.join(home, '.cache', 'codex-runtimes', 'codex-primary-runtime', 'dependencies', 'python', 'python.exe'),
    ...['314', '313', '312'].map(v => path.join(home, 'AppData', 'Local', 'Programs', 'Python', 'Python' + v, 'python.exe')),
  ].find(file => fs.existsSync(file));
  if (!python) throw new Error('Workspace Chat Orchestrator needs the Codex Python runtime or a local Python 3.12–3.14 installation.');
  return new Promise((resolve, reject) => {
    const child = spawn(python, ['-I', '-B', script, '--no-browser'], {
      cwd, shell: false, windowsHide: true, detached: true, stdio: 'ignore',
    });
    child.once('error', () => reject(new Error('Could not start Workspace Chat Orchestrator. Check its installation.')));
    let failed = false;
    child.once('exit', code => { failed = code !== 0; });
    child.once('spawn', () => { child.unref(); resolve({ get failed() { return failed; } }); });
  });
}

async function launch({ enabled, open, check = probe, run = start, wait = delay }) {
  if (!enabled()) return;
  let status = await check();
  if (status === 'offline' && enabled()) {
    const child = await run();
    const end = Date.now() + 10000;
    for (let i = 0; i < 50 && Date.now() < end && enabled(); i++) {
      await wait(200);
      status = await check();
      if (status === 'ready' || status === 'occupied') break;
      if (child?.failed) throw new Error('Workspace Chat Orchestrator exited during startup. Run its launcher to see the error or reinstall the companion.');
    }
  }
  if (!enabled()) return;
  if (status === 'unresponsive') throw new Error('The service on port 47631 is not responding. Restart Workspace Chat Orchestrator.');
  if (status === 'occupied') throw new Error('Another service is using port 47631. Check Workspace Chat Orchestrator and retry.');
  if (status !== 'ready') throw new Error('Workspace Chat Orchestrator did not start. Check the companion installation.');
  if (!await open(origin)) throw new Error('Could not open Workspace Chat Orchestrator in the default browser.');
}

let opening;
function openOrchestrator(vscode) {
  opening ??= launch({
    enabled: () => !!bridgeTarget(vscode),
    open: url => vscode.env.openExternal(vscode.Uri.parse(url)),
  }).finally(() => { opening = undefined; });
  return opening;
}

module.exports = { openOrchestrator, launch };
