'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const http = require('node:http');
const { setTimeout: delay } = require('node:timers/promises');
const { validId } = require('./catalog');

// A non-path target distinguishes an empty window from a home-folder project.
const noFolder = 'No folder';

function bridgeWorkspace({ workspace, env }, platform = process.platform) {
  if (!['win32', 'darwin', 'linux'].includes(platform) || !workspace.isTrusted || env.remoteName) return;
  const roots = workspace.workspaceFolders;
  if (!roots?.length) return workspace.workspaceFile ? undefined : noFolder;
  if (roots.some(f => f.uri.scheme !== 'file')) return;
  const uri = workspace.workspaceFile ?? roots[0].uri;
  if (uri.scheme === 'file') return uri.fsPath;
}

function bridgeTarget(vscode, platform) {
  const target = bridgeWorkspace(vscode, platform);
  if (target && vscode.workspace.getConfiguration('workspaceChats').inspect('enableLocalBridge')?.globalValue === true) return target;
}

// A completed native command only means the request was dispatched. Wait for
// the corresponding editor in this window before acknowledging it as focused.
async function openAndConfirm(vscode, sidebar, req, openCodex, current, wait = delay) {
  const codex = req.provider === 'Codex';
  const provider = vscode.extensions.getExtension(codex ? 'openai.chatgpt' : 'anthropic.claude-code');
  if (!provider) return 'missing';
  const id = codex ? req.id : 'claude:' + req.id;
  const valid = () => current() && Date.now() < req.expires;
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Expired')), Math.max(0, req.expires - Date.now() - 400));
  });
  const bounded = work => Promise.race([work, deadline]);
  try {
    await bounded(provider.activate?.());
    if (!valid()) return 'expired';
    sidebar.bridgeRequested = true;
    // VS Code knows the view's current container. Reveal it before selecting
    // the editor, without toggling a sidebar or moving the user's layout.
    if (!sidebar.sessions.visible) {
      const reveal = async () => {
        try {
          await vscode.commands.executeCommand('workspaceChats.sessions.focus', { preserveFocus: true });
        } catch { /* The chat can still open if the view is unavailable. */ }
      };
      await bounded(Promise.race([reveal(), delay(1500, undefined, { ref: false })]));
      if (!valid()) return 'expired';
    }
    if (codex) await bounded(openCodex(req.id));
    else {
      void sidebar.sessions.refreshClaude?.().catch(() => {});
      await bounded(vscode.commands.executeCommand('claude-vscode.editor.open', req.id, undefined, vscode.ViewColumn.Active));
    }
    for (let attempt = 0; attempt < 25 && valid(); attempt++) {
      if (vscode.window.state.focused && sidebar.activeLastChat() === id) {
        if (!codex && sidebar.preferences.claude?.[id]?.unread) {
          void sidebar.sessions.changeClaude(id, { unread: false }).catch(() => {});
        }
        return 'ok';
      }
      await bounded(wait(200));
    }
    return valid() && sidebar.activeLastChat() === id ? 'unfocused' : 'unconfirmed';
  } catch (err) { return err.message === 'Expired' ? 'unconfirmed' : 'error'; }
  finally { clearTimeout(timer); }
}

// This capability only requests the next waiting chat. It cannot read the
// dashboard, choose a path or carry a prompt from the workspace.
function requestNext(key) {
  return new Promise((resolve, reject) => {
    const request = http.request({ host: '127.0.0.1', port: 47631, path: '/api/next', method: 'POST',
      agent: false, headers: { 'X-Workspace-Next': key, 'Content-Length': 0 } }, response => {
      response.resume();
      if (response.statusCode === 204) resolve();
      else reject(new Error(response.statusCode === 409 ? 'No waiting chat is available.' :
        'Could not confirm the next chat. Check Workspace Chat Orchestrator.'));
    });
    request.setTimeout(60000, () => request.destroy(new Error('Workspace Chat Orchestrator timed out.')));
    request.once('error', reject);
    request.end();
  });
}

// A user-level mailbox, never a workspace directory. Only the two editor
// operations below are exposed. Requests cannot supply a path to open.
function localBridge(vscode, sidebar, openCodex, dir = path.join(os.homedir(), '.session-deck'), platform = process.platform) {
  const { workspace, env, window } = vscode;
  let active, status, attention, opening;
  function hide() { attention = undefined; status?.hide(); }

  const target = () => bridgeTarget(vscode, platform);

  function connect(folder) {
    const instance = randomUUID();
    const file = suffix => path.join(dir, instance + suffix);
    const remove = suffix => fs.unlink(file(suffix)).catch(() => {});
    let stopped = false, busy = false, dispatching = false, last = 0, reading = 0;
    const current = () => !stopped && target() === folder;
    async function updateAttention() {
      const data = JSON.parse(await fs.readFile(path.join(dir, 'attention.json'), 'utf8').catch(() => 'null'));
      if (!current()) return;
      if (!Number.isSafeInteger(data?.count) || data.count <= 0 || !/^[a-f0-9]{48}$/.test(data.key) ||
          !Number.isFinite(data.time) || Math.abs(Date.now() - data.time) > 30000) return hide();
      attention = data;
      if (!status) {
        status = window.createStatusBarItem(vscode.StatusBarAlignment.Left, 1);
        status.name = 'Workspace Chats';
        status.command = 'workspaceChats.nextWaiting';
        status.tooltip = 'Open the next waiting chat in its workspace';
      }
      status.text = '$(comment-discussion) ' + data.count + ' waiting';
      status.show();
    }

    async function tick() {
      if (busy || stopped) return;
      busy = true;
      try {
        const online = await fs.stat(path.join(dir, 'online')).catch(() => null);
        if (!online || Math.abs(Date.now() - online.mtimeMs) > 30000) {
          hide();
          if (last) await remove('.window');
          last = 0;
          return;
        }
        if (stopped || folder !== target()) return;
        if (Date.now() - last > 2500) {
          await updateAttention().catch(hide);
          if (!current()) return;
          const now = Date.now();
          if (!sidebar.sessions.visible && now - reading >= 6500) {
            reading = now;
            void sidebar.refreshHistory().catch(() => {});
          }
          const states = {};
          const observed = sidebar.bridgeObserved || 0;
          for (const row of now - observed <= 15000 ? sidebar.rows.values() : []) {
            if (validId(row.id) && ['approval', 'waiting', 'running'].includes(row.display))
              states[row.id] = row.display;
          }
          const info = { target: folder, scheme: env.uriScheme, version: vscode.version, pid: process.pid,
            focused: window.state.focused, roots: (workspace.workspaceFolders || []).map(f => f.uri.fsPath),
            tabs: [...sidebar.openIds].filter(validId), states, observed, confirmedOpens: true,
            claudeTabs: [...sidebar.sessions.claudeTabs(true).values()].map(id => id.slice(7)).filter(validId) };
          await fs.writeFile(file('.tmp'), JSON.stringify(info), { flag: 'wx', mode: 0o600 });
          await fs.rename(file('.tmp'), file('.window'));
          last = Date.now();
        }
        if (dispatching) return;
        const stat = await fs.lstat(file('.request')).catch(() => null);
        if (!stat?.isFile() || stat.size > 4096) return;
        const raw = await fs.readFile(file('.request'), 'utf8');
        await fs.unlink(file('.request'));
        const req = JSON.parse(raw);
        if (stopped || target() !== folder || req.target !== folder || !validId(req.id) || !validId(req.nonce) ||
            !Number.isFinite(req.expires) || req.expires <= Date.now() || req.expires > Date.now() + 30000 ||
            !['Claude', 'Codex'].includes(req.provider)) return;
        // Native activation can take seconds. Continue publishing heartbeats.
        dispatching = true;
        void reply(req).catch(() => {}).finally(() => { dispatching = false; last = 0; });
      } catch { await remove('.tmp'); } // Lost heartbeat, partial request or profile unavailable.
      finally {
        if (stopped) await remove('.window');
        busy = false;
      }
    }
    async function reply(req) {
      const result = await openAndConfirm(vscode, sidebar, req, openCodex, current);
      if (!current() || Date.now() >= req.expires) return;
      const temp = path.join(dir, req.nonce + '.tmp');
      await fs.writeFile(temp, result, { flag: 'wx', mode: 0o600 });
      try {
        if (current() && Date.now() < req.expires) await fs.rename(temp, path.join(dir, req.nonce + '.reply'));
      } finally { await fs.unlink(temp).catch(() => {}); }
    }
    const timer = setInterval(tick, 650);
    void tick();
    return { folder, dispose() {
      stopped = true;
      sidebar.bridgeRequested = false;
      hide();
      clearInterval(timer);
      return Promise.all([remove('.window'), remove('.request')]);
    }};
  }

  function refresh() {
    const folder = target();
    if (folder === active?.folder) return;
    active?.dispose();
    active = folder ? connect(folder) : undefined;
  }
  const config = workspace.onDidChangeConfiguration(e => {
    if (e.affectsConfiguration('workspaceChats.enableLocalBridge')) refresh();
  });
  const folders = workspace.onDidChangeWorkspaceFolders(refresh);
  const trust = workspace.onDidGrantWorkspaceTrust(refresh);
  refresh();
  return {
    async next() {
      if (!active || active.folder !== target() || !attention || Math.abs(Date.now() - attention.time) > 30000)
        throw new Error('Open Workspace Chat Orchestrator to check for waiting chats.');
      opening ??= requestNext(attention.key).finally(() => { opening = undefined; });
      return opening;
    },
    dispose() { config.dispose(); folders.dispose(); trust.dispose(); const cleanup = active?.dispose(); status?.dispose(); return cleanup; },
  };
}

module.exports = { noFolder, localBridge, bridgeWorkspace, bridgeTarget, openAndConfirm };
