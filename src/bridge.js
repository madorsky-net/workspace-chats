'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { validId } = require('./catalog');

function bridgeTarget({ workspace, env }, platform = process.platform) {
  if (platform !== 'win32' || !workspace.isTrusted || env.remoteName ||
      workspace.getConfiguration('workspaceChats').inspect('enableLocalBridge')?.globalValue !== true) return;
  const roots = workspace.workspaceFolders;
  if (!roots?.length || roots.some(f => f.uri.scheme !== 'file')) return;
  const uri = workspace.workspaceFile ?? roots[0].uri;
  if (uri.scheme === 'file') return uri.fsPath;
}

// A user-level mailbox, never a workspace directory. Only the two editor
// operations below are exposed. Requests cannot supply a path to open.
function localBridge(vscode, sidebar, openCodex, dir = path.join(os.homedir(), '.session-deck'), platform = process.platform) {
  const { workspace, env, window } = vscode;
  let active;

  const target = () => bridgeTarget(vscode, platform);

  function connect(folder) {
    const instance = randomUUID();
    const file = suffix => path.join(dir, instance + suffix);
    const remove = suffix => fs.unlink(file(suffix)).catch(() => {});
    let stopped = false, busy = false, last = 0;

    async function tick() {
      if (busy || stopped) return;
      busy = true;
      try {
        const online = await fs.stat(path.join(dir, 'online')).catch(() => null);
        if (!online || Math.abs(Date.now() - online.mtimeMs) > 30000) {
          if (last) await remove('.window');
          last = 0;
          return;
        }
        if (stopped || folder !== target()) return;
        if (Date.now() - last > 2500) {
          const states = {};
          for (const row of sidebar.rows.values()) {
            if (validId(row.id) && ['approval', 'waiting', 'question', 'running'].includes(row.display))
              states[row.id] = row.display;
          }
          const info = { target: folder, scheme: env.uriScheme, version: vscode.version, pid: process.pid,
            focused: window.state.focused, roots: workspace.workspaceFolders.map(f => f.uri.fsPath),
            tabs: [...sidebar.openIds].filter(validId), states,
            claudeTabs: [...sidebar.sessions.claudeTabs().values()].map(id => id.slice(7)).filter(validId) };
          await fs.writeFile(file('.tmp'), JSON.stringify(info), { flag: 'wx', mode: 0o600 });
          await fs.rename(file('.tmp'), file('.window'));
          last = Date.now();
        }
        const stat = await fs.lstat(file('.request')).catch(() => null);
        if (!stat?.isFile() || stat.size > 4096) return;
        const raw = await fs.readFile(file('.request'), 'utf8');
        await fs.unlink(file('.request'));
        const req = JSON.parse(raw);
        if (stopped || target() !== folder || req.target !== folder || !validId(req.id) || !validId(req.nonce) ||
            !Number.isFinite(req.expires) || req.expires <= Date.now() || req.expires > Date.now() + 30000 ||
            !['Claude', 'Codex'].includes(req.provider)) return;
        const codex = req.provider === 'Codex';
        let result = 'missing';
        if (vscode.extensions.getExtension(codex ? 'openai.chatgpt' : 'anthropic.claude-code')) {
          try {
            if (codex) await openCodex(req.id);
            else await vscode.commands.executeCommand('claude-vscode.editor.open', req.id, undefined, vscode.ViewColumn.Active);
            result = 'ok';
          } catch { result = 'error'; }
        }
        if (!stopped && Date.now() < req.expires)
          await fs.writeFile(path.join(dir, req.nonce + '.reply'), result, { flag: 'wx', mode: 0o600 });
        last = 0;
      } catch { await remove('.tmp'); } // Lost heartbeat, partial request or profile unavailable.
      finally {
        if (stopped) await remove('.window');
        busy = false;
      }
    }
    const timer = setInterval(tick, 650);
    void tick();
    return { folder, dispose() {
      stopped = true;
      clearInterval(timer);
      void remove('.window');
      void remove('.request');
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
  refresh();
  return { dispose() { config.dispose(); folders.dispose(); active?.dispose(); } };
}

module.exports = { localBridge, bridgeTarget };
