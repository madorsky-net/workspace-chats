const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {spawn, spawnSync} = require('node:child_process');
const assert = require('node:assert/strict');
const {DatabaseSync} = require('node:sqlite');
const [manifest, editor] = process.argv.slice(2);
const f = JSON.parse(fs.readFileSync(manifest));
const dir = fs.realpathSync(f.dir);
assert.equal(fs.realpathSync(manifest), path.join(dir,'fixture.json'));
assert.match(path.basename(dir), /^host-[\w-]+$/);
assert.equal(fs.realpathSync(f.home), path.join(dir,'codex-home'));
assert.equal(fs.realpathSync(f.folders[0]), path.join(dir,'project'));
const extensions = fs.realpathSync(path.join(dir,'extensions'));
assert.equal(extensions,path.join(dir,'extensions'));
assert.ok(fs.readdirSync(extensions).some(name=>name.startsWith('madorsky-net.workspace-chats-')),'Install the packaged PR into the isolated extensions directory first.');
const env = Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(VSCODE_|ELECTRON_RUN_AS_NODE$)/i.test(k)));
env.CODEX_HOME = f.home;
env.WORKSPACE_CHATS_REVIEW_PROJECT = f.folders[0];
const profile = path.join(dir,'interactive-review');
const focus = spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-ExecutionPolicy','RemoteSigned','-File',path.join(__dirname,'focus-existing.ps1'),profile],{windowsHide:true});
if (focus.status === 0) process.exit(0);
const userDir = path.join(profile,'User');
fs.mkdirSync(userDir,{recursive:true});
const settings = path.join(userDir,'settings.json');
if (!fs.existsSync(settings)) {
  const initial = JSON.parse(fs.readFileSync(path.join(dir,'vscode','User','settings.json')));
  initial['window.title'] = 'Workspace Chats PR preview — ${rootName}';
  initial['workbench.startupEditor'] = 'none';
  initial['workbench.sideBar.location'] = 'left';
  // VS Code persists view-container placement in the profile database, outside settings.json.
  const storage = path.join(userDir, 'globalStorage');
  fs.mkdirSync(storage, {recursive:true});
  const db = new DatabaseSync(path.join(storage, 'state.vscdb'));
  try {
    db.exec('CREATE TABLE IF NOT EXISTS ItemTable (key TEXT UNIQUE ON CONFLICT REPLACE, value BLOB)');
    const key = 'views.customizations';
    const row = db.prepare('SELECT value FROM ItemTable WHERE key = ?').get(key);
    const views = row ? JSON.parse(Buffer.from(row.value).toString()) : {};
    views.viewContainerLocations ??= {};
    // VS Code's ViewContainerLocation.AuxiliaryBar corresponds to the Secondary Side Bar.
    views.viewContainerLocations['workbench.view.extension.workspace-chats'] = 2;
    db.prepare('INSERT OR REPLACE INTO ItemTable (key, value) VALUES (?, ?)').run(key, JSON.stringify(views));
  } finally {
    db.close();
  }
  env.WORKSPACE_CHATS_REVIEW_SHOW_EXPLORER = '1';
  fs.writeFileSync(settings,JSON.stringify(initial,null,2));
}
const fd = fs.openSync(path.join(dir,'interactive-review.log'),'a');
const child = spawn(editor,[
  '--user-data-dir', profile, '--extensions-dir', extensions,
  '--extensionDevelopmentPath',path.join(__dirname,'focus-view'),
  '--folder-uri',pathToFileURL(f.folders[0]).href,
  '--skip-welcome','--skip-release-notes','--force-renderer-accessibility',
  '--disable-gpu','--in-process-gpu'
],{env,detached:true,stdio:['ignore',fd,fd]});
fs.closeSync(fd);
child.on('error',e=>{console.error(e); process.exitCode=1;});
child.unref();