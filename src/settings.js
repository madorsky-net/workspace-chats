'use strict';

const vscode = require('vscode');

// Current name → name before 0.22.11. Both sit under workspaceChats.
const renamed = {
  'codex.enabled': 'enableCodex',
  'codex.syncGroups': 'syncWorkspaceGroups',
  'codex.autoUseReset': 'autoUseCodexReset',
  'codex.autoRefreshTabTitle': 'autoRefreshTabTitle',
  'claude.enabled': 'enableClaude',
};
const properties = Object.assign({}, ...require('../package.json').contributes.configuration.map(s => s.properties));

// Earlier values that could not be copied in this window. They still apply, except
// for automatic resets, which never rely on an earlier name.
const uncopied = new Map();
const earlier = (field, name) => uncopied.get(field + ':' + name);

function readSetting(name) {
  const config = vscode.workspace.getConfiguration('workspaceChats');
  if (!uncopied.size) return config.get(name);
  return config.inspect(name)?.workspaceValue ?? earlier('workspaceValue', name) ?? userSetting(name);
}

// The User value in force, which first-time setup shows and saves over.
function userSetting(name) {
  const values = vscode.workspace.getConfiguration('workspaceChats').inspect(name);
  // First-use setup can open before VS Code exposes every contributed default.
  return values?.globalValue ?? earlier('globalValue', name) ?? values?.defaultValue ??
    properties['workspaceChats.' + name]?.default;
}

// Settings have been renamed twice: codexChats.* became workspaceChats.* after
// 0.20.86, and provider settings gained a codex. or claude. prefix in 0.22.11.
// Each value is copied once per scope, at its original scope. The earlier key
// stays, so a rollback or a synced machine on an older version still sees it.
// A marker per scope stops a later Reset from bringing the value back. Until a
// scope is complete, its marker lists the finished settings.
const firstMarker = 'settingsMigratedFromCodexChats';
const providerMarker = 'settingsMigratedToProviderNames';
const resetMarker = 'autoResetSettingMigrated';

async function migrateSettings(context) {
  const { Global, Workspace, WorkspaceFolder } = vscode.ConfigurationTarget;
  const scopes = [[Global, 'globalValue', undefined, context.globalState, ''],
    [Workspace, 'workspaceValue', undefined, context.workspaceState, '']];
  if (vscode.workspace.workspaceFile) {
    for (const folder of vscode.workspace.workspaceFolders || []) {
      scopes.push([WorkspaceFolder, 'workspaceFolderValue', folder.uri, context.workspaceState, ':' + folder.uri.toString()]);
    }
  }
  // Settings Sync carries the first User marker, so another machine cannot redo a
  // finished copy. The provider marker stays local: a machine that syncs extension
  // data but not settings would otherwise skip a copy it still needs.
  context.globalState.setKeysForSync?.([firstMarker]);
  uncopied.clear();
  // In a remote window, User settings can belong to the remote machine. Chats are
  // unavailable there anyway, so leave the copy to the next local window.
  const remote = !!vscode.env.remoteName;
  let failed = false;
  for (const [target, field, uri, state, suffix] of scopes) {
    const first = !state.get(firstMarker + suffix);
    const progress = state.get(providerMarker + suffix);
    const second = progress !== true;
    const finished = new Set(Array.isArray(progress) ? progress : []);
    if (!first && !second) continue;
    const inspect = key => vscode.workspace.getConfiguration(undefined, uri).inspect(key)?.[field];
    let complete = true;
    for (const [key, spec] of Object.entries(properties)) {
      if (spec.scope === 'machine' || uri && spec.scope !== 'resource') continue;
      const name = key.slice('workspaceChats.'.length);
      if (finished.has(name)) continue;
      const old = renamed[name];
      // The nearest earlier name wins. A value reset after the first copy stays reset.
      const value = (old && second ? inspect('workspaceChats.' + old) : undefined) ??
        (first ? inspect('codexChats.' + (old ?? name)) : undefined);
      if (value === undefined) continue;
      if (!remote && inspect(key) === undefined) {
        try { await vscode.workspace.getConfiguration(undefined, uri).update(key, value, target); }
        catch { /* Checked below. */ }
      }
      if (inspect(key) !== undefined) finished.add(name);
      else {
        complete = false;
        uncopied.set(field + ':' + name, value);
      }
    }
    if (remote) continue;
    if (complete) {
      await state.update(firstMarker + suffix, true);
      await state.update(providerMarker + suffix, true);
    } else {
      failed = true;
      await state.update(providerMarker + suffix, [...finished]);
    }
  }
  if (remote) return;
  if (!await migrateAutoReset(context.globalState, Global)) failed = true;
  if (failed) void vscode.window.showWarningMessage('Workspace Chats could not copy all settings to their new names. ' +
    'It will try again after a restart. Check that settings.json is saved, writable and free of errors.');
}

// Automatic use spends a banked reset without asking, so this choice is moved
// instead of copied. A leftover "on" would otherwise return after opting out here
// and rolling back. Only this machine's User value counts. The earlier key stays
// declared as a machine setting, which keeps Settings Sync from sharing it.
async function migrateAutoReset(state, Global) {
  const config = () => vscode.workspace.getConfiguration('workspaceChats');
  const old = renamed['codex.autoUseReset'];
  const previous = config().inspect(old)?.globalValue;
  const chosen = () => config().inspect('codex.autoUseReset')?.globalValue;
  if (previous === undefined) return true;
  try {
    if (!state.get(resetMarker) && chosen() === undefined) {
      await config().update('codex.autoUseReset', previous, Global);
      if (chosen() !== previous) return false;
    }
    // If the removal below fails, a later Reset must not turn this back on.
    await state.update(resetMarker, true);
    await config().update(old, undefined, Global);
    if (config().inspect(old)?.globalValue !== undefined) return false;
    await state.update(resetMarker, undefined);
    return true;
  } catch { return false; }
}

module.exports = { renamed, properties, readSetting, userSetting, migrateSettings };
