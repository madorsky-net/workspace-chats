'use strict';

const { spawn } = require('node:child_process');
const path = require('node:path');
const readline = require('node:readline');

// One read-only Windows helper per window. Reuse it across visible-list
// refreshes, and stop it when there are no open locked chats to inspect.
class LockOwners {
  async query(directory, ids) {
    if (!ids.length) { if (!this.pending) this.close(); return {}; }
    if (this.pending) {
      await this.response;
      return this.query(directory, ids);
    }
    if (Date.now() < (this.retryAt || 0)) return {};
    const coldStart = !this.child;
    this.diagnostic = coldStart ? 'starting Windows helper' : 'waiting for owner lookup';
    if (coldStart) {
      const exe = path.join(process.env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
      const child = spawn(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned',
        '-File', path.join(__dirname, 'lockOwners.ps1')], {
        cwd: path.dirname(exe), windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'],
      });
      this.child = child;
      const failed = (reason) => {
        if (this.child !== child) return;
        this.diagnostic = 'helper failed: ' + reason;
        this.retryAt = Date.now() + 60000;
        this.close();
      };
      child.on('error', failed);
      child.stdin.on('error', failed);
      child.once('exit', failed);
      readline.createInterface({ input: child.stdout }).on('line', line => {
        if (this.child !== child || !this.pending) return;
        if (line === 'ready') { this.diagnostic = 'waiting for owner lookup'; return; }
        try {
          const owners = JSON.parse(line);
          this.diagnostic = Object.keys(owners).length ? 'owner identified' : 'lookup returned no verified owner';
          this.pending(owners);
        } catch { failed('invalid response'); }
      });
    }
    this.response = new Promise(resolve => {
      const timer = setTimeout(() => {
        this.diagnostic += ' (timed out)';
        this.retryAt = Date.now() + 60000;
        this.close();
      }, coldStart ? 35000 : 12000);
      this.pending = owners => {
        clearTimeout(timer);
        this.pending = undefined;
        resolve(owners);
      };
      this.child.stdin.write(JSON.stringify({ directory, ids, hostPid: process.pid }) + '\n');
    });
    return this.response;
  }

  close() {
    const child = this.child;
    this.child = undefined;
    this.pending?.({});
    child?.kill();
  }
}

module.exports = { LockOwners };
