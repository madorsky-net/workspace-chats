const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const [manifest, executable, number] = process.argv.slice(2);
assert.match(number,/^[1-9]\d*$/);
const fixture = JSON.parse(fs.readFileSync(manifest));
const host = fs.realpathSync(fixture.dir);
assert.match(path.basename(host),/^host-[\w-]+$/);
assert.equal(fs.realpathSync(manifest),path.join(host,'fixture.json'));
const quote = s => {
  assert.ok(!/["%\r\n]/.test(s),'Unsupported Windows launcher path');
  return '"'+s+'"';
};
const node = quote(process.execPath);
const script = quote(path.join(__dirname,'open.cjs'));
const args = node+' '+script+' '+quote(fs.realpathSync(manifest));
const editor = quote(fs.realpathSync(executable));
const dest = path.join(path.dirname(host),'Try-PR-'+number+'.cmd');
const lines = ['@echo off','setlocal DisableDelayedExpansion',
  'if exist '+editor+' (', '  '+args+' '+editor, ') else (',
  '  '+args+' "%LOCALAPPDATA%\\Programs\\Microsoft VS Code\\Code.exe"',')',
  'if errorlevel 1 pause'];
fs.writeFileSync(dest,lines.join('\r\n')+'\r\n');
console.log(dest);