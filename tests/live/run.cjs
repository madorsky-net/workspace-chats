'use strict';

// The webviews belong to the official extensions. Drive the visible composers in
// this disposable Electron process only, with no debugging connection to a user window.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const [run, exe, codex, claude] = process.argv.slice(2);
const project = path.join(run, 'project'), profile = path.join(run, 'profile');
const file = name => path.join(run, name);
const read = name => {
  try { return JSON.parse(fs.readFileSync(file(name), 'utf8')); } catch { return undefined; }
};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const prompts = fs.existsSync(file('grouped')) ? {
  'openai.chatgpt': 'Our demo app leaves empty folders behind. How can we safely remove only the empty ones? One sentence, no tools or file access.',
  'anthropic.claude-code': 'A demo app crashes on a Mac after an update. What is one useful diagnostic step? One sentence, no tools or file access.',
} : {
  'openai.chatgpt': 'Without using tools or reading files, give one short sentence explaining how to remove duplicate rows from a spreadsheet.',
  'anthropic.claude-code': 'Without using tools or reading files, give one short sentence explaining how to restore a deleted Git branch.',
};

function start() {
  assert.ok(!process.env.CI && /^workspace-chats-live-[0-9a-f-]{36}$/i.test(path.basename(run)));
  assert.equal(fs.readdirSync(project).length, 0);
  const user = path.join(profile, 'User');
  fs.mkdirSync(user, { recursive: true });
  fs.writeFileSync(path.join(user, 'settings.json'), JSON.stringify({
    'extensions.autoUpdate': false, 'extensions.autoCheckUpdates': false, 'telemetry.telemetryLevel': 'off',
    'update.mode': 'none', 'workbench.startupEditor': 'none', 'window.restoreWindows': 'none',
    'window.dialogStyle': 'custom', 'workspaceChats.claude.enabled': true, 'workspaceChats.autoTitleEmoji': true,
    'workspaceChats.codex.syncGroups': false, 'workspaceChats.codex.autoRefreshTabTitle': false,
    'workspaceChats.restoreLastChatOnStartup': false, 'claudeCode.preferredLocation': 'panel',
  }), { flag: 'wx' });
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(VSCODE_|ELECTRON_RUN_AS_NODE$)/i.test(k)));
  env.WORKSPACE_CHATS_LIVE = run;
  return spawn(exe, ['--user-data-dir', profile, '--extensions-dir', file('extensions'),
    '--extensionDevelopmentPath', codex, '--extensionDevelopmentPath', claude, '--extensionDevelopmentPath', __dirname,
    '--folder-uri', require('node:url').pathToFileURL(project).href, '--skip-welcome', '--skip-release-notes',
    '--disable-workspace-trust', '--hidden-window', '--disable-gpu', '--remote-debugging-port=0'],
  { cwd: project, env, windowsHide: true, stdio: 'ignore' });
}

let child, socket, serial = 0;
const pending = new Map(), sessions = new Map();
async function waitFor(label, check, seconds = 90) {
  const end = Date.now() + seconds * 1000;
  do {
    if (read('failure')) throw Error(read('failure'));
    if (child.exitCode != null) throw Error('The test window exited early');
    const result = await check();
    if (result) return result;
    await pause(600);
  } while (Date.now() < end);
  throw Error('Timed out waiting for ' + label);
}
function send(method, params = {}, sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++serial;
    const timer = setTimeout(() => reject(Error('Timeout in ' + method)), 10000);
    pending.set(id, ({ result, error }) => {
      clearTimeout(timer);
      if (error) reject(Error(error.message));
      else resolve(result);
    });
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
}
async function connect() {
  const [port, endpoint] = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').trim().split(/\r?\n/);
  socket = new WebSocket('ws://127.0.0.1:' + port + endpoint);
  socket.onmessage = ({ data }) => {
    const msg = JSON.parse(data);
    const contexts = sessions.get(msg.sessionId);
    if (msg.method === 'Runtime.executionContextCreated' && msg.params.context.auxData?.isDefault) contexts.add(msg.params.context.id);
    if (msg.method === 'Runtime.executionContextDestroyed') contexts.delete(msg.params.executionContextId);
    if (msg.method === 'Runtime.executionContextsCleared') contexts.clear();
    pending.get(msg.id)?.(msg);
    pending.delete(msg.id);
  };
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
}

const attached = new Map();
async function inspect(extension, fn, arg) {
  const { targetInfos } = await send('Target.getTargets');
  for (const t of targetInfos) {
    if (extension ? t.type !== 'iframe' || !t.url.startsWith('vscode-webview:') ||
      new URL(t.url).searchParams.get('extensionId')?.toLowerCase() !== extension :
      t.type !== 'page' || !t.url.startsWith('vscode-file:')) continue;
    let session = attached.get(t.targetId);
    if (!session) {
      session = (await send('Target.attachToTarget', { targetId: t.targetId, flatten: true })).sessionId;
      attached.set(t.targetId, session);
      sessions.set(session, new Set());
      await send('Runtime.enable', {}, session);
    }
    for (const contextId of sessions.get(session)) {
      const { result } = await send('Runtime.evaluate', { contextId, returnByValue: true,
        expression: '(' + fn + ')(' + JSON.stringify(arg) + ')' }, session);
      if (result?.value) return { session, value: result.value };
    }
  }
}

// Only accept Claude's confirmation for the exact empty project created by this run.
async function checkTrust() {
  const dialog = await inspect(null, () => document.querySelector('.monaco-dialog-box')?.innerText);
  if (!dialog?.value.includes('Trust this folder in Claude Code?')) return;
  assert.ok(dialog.value.toLowerCase().split('\n').includes(project.toLowerCase()));
  assert.equal(fs.readdirSync(project).length, 0);
  for (let dir = fs.realpathSync(project); ; dir = path.dirname(dir)) {
    assert.ok(!fs.existsSync(path.join(dir, '.mcp.json')), 'Use a clean output directory without inherited MCP configuration');
    if (dir === path.dirname(dir)) break;
  }
  return inspect(null, folder => {
    const box = document.querySelector('.monaco-dialog-box');
    if (!box?.innerText.includes('Trust this folder in Claude Code?') ||
        !box.innerText.toLowerCase().split('\n').includes(folder.toLowerCase())) return;
    const button = [...box.querySelectorAll('.monaco-button')].find(b => b.textContent.trim() === 'Trust folder');
    if (!button) return;
    button.click();
    return true;
  }, project);
}

async function submit(ext) {
  const prompt = prompts[ext];
  // Claude can render a temporary input before it checks the new project.
  // Wait for confirmation and the real composer before inserting any text.
  if (ext === 'anthropic.claude-code') {
    await waitFor('Claude project trust confirmation', checkTrust);
    await waitFor('Claude trust dialog to close', async () =>
      !await inspect(null, () => !!document.querySelector('.monaco-dialog-box')));
    await pause(2000);
  }
  const { session } = await waitFor(ext + ' composer (check sign-in)', async () => {
    return inspect(ext, id => {
      if (id === 'openai.chatgpt' && /Codex in your IDE|Back/.test(document.body.innerText)) {
        const next = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Next');
        if (next) { next.click(); return; }
      }
      const selector = id === 'openai.chatgpt' ? '.ProseMirror[contenteditable=true]' : '[contenteditable=plaintext-only]';
      const boxes = [...document.querySelectorAll(selector)].filter(x => x.getBoundingClientRect().width);
      if (boxes.length !== 1 || boxes[0].textContent) return;
      boxes[0].focus();
      return document.activeElement === boxes[0];
    }, ext);
  });
  await send('Input.insertText', { text: prompt }, session);
  await pause(500);
  await waitFor(ext + ' to accept the exact test prompt', async () =>
    (await inspect(ext, text => document.activeElement.textContent === text, prompt))?.session === session, 8);
  for (const type of ['keyDown', 'keyUp']) {
    await send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 }, session);
  }
  console.log('Sent one prompt to', ext);
}

async function verify(provider, ext) {
  await submit(ext);
  let previous;
  await waitFor(provider + ' completed turn, saved title and sidebar emoji', async () => {
    const row = read('report')?.find(r => r.provider === provider);
    if (!row?.name || !row.icon || !['completed', 'finished'].includes(row.state)) return;
    assert.equal(row.title, row.name);
    assert.ok(!row.custom, 'Claude must supply its own AI title');
    assert.ok(!prompts[ext].startsWith(row.name.replace(/…$/, '')) && !row.name.startsWith(row.icon));
    const visible = await inspect('madorsky-net.workspace-chats', r =>
      [...document.querySelectorAll('.label[data-emoji]')].some(el => el.textContent === r.name && el.dataset.emoji === r.icon), row);
    if (!visible) return;
    if (provider === 'Codex') {
      assert.ok(row.linked, 'The original native tab should be linked');
      assert.equal(row.grouped, fs.existsSync(file('grouped')));
    }
    if (previous === row.name) return true;
    previous = row.name;
    console.log(provider, row.icon, row.name);
    await pause(1500);
  }, 150);
}

async function main() {
  child = start();
  try {
    await waitFor('disposable profile', () => read('ready'));
    console.log(read('versions'));
    await connect();
    await verify('Codex', 'openai.chatgpt');
    fs.writeFileSync(file('reselect'), 'true');
    await waitFor('reuse of the same native editor', () => read('reused'));
    fs.writeFileSync(file('claude'), 'true');
    await verify('Claude', 'anthropic.claude-code');
    console.log('Both native titles verified');
  } finally {
    socket?.close();
    fs.writeFileSync(file('done'), 'true');
    setTimeout(() => { if (child.exitCode === null) child.kill(); }, 12000).unref();
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
