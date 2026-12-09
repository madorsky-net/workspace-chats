'use strict';

const { setTimeout: delay } = require('node:timers/promises');
const { engines } = require('../package.json');
const stableVersion = /^\d+\.\d+\.\d+$/;

function compare(a, b) {
  const left = a.split('.').map(Number), right = b.split('.').map(Number);
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
}

function twoMonthsAgo(now) {
  const cutoff = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 2, 1));
  const lastDay = new Date(Date.UTC(cutoff.getUTCFullYear(), cutoff.getUTCMonth() + 1, 0)).getUTCDate();
  cutoff.setUTCDate(Math.min(now.getUTCDate(), lastDay));
  return cutoff;
}

function selectVersions(releases, minimum, now) {
  const line = version => version.slice(0, version.lastIndexOf('.'));
  const cutoff = twoMonthsAgo(now);
  const recentLines = new Set(releases.filter(r => r.date >= cutoff).map(r => line(r.version)));
  const versions = releases.map(r => r.version).sort(compare);
  if (!versions.includes(minimum)) throw new Error('Minimum editor missing from stable release index');
  recentLines.add(line(versions.at(-1)));
  return versions.filter(version => version === minimum || recentLines.has(line(version)));
}

async function request(url, method = 'GET') {
  for (let attempt = 1; ; attempt++) {
    try {
      const response = await fetch(url, { method, signal: AbortSignal.timeout(30000) });
      if (!response.ok) throw new Error(url + ' returned ' + response.status);
      return response;
    } catch (error) {
      if (attempt === 3) throw error;
      await delay(attempt * 1000);
    }
  }
}

async function main() {
  const range = process.argv[2] || engines.vscode;
  const minimum = range.slice(1);
  if (range[0] !== '^' || !stableVersion.test(minimum)) throw new Error('Expected a caret editor minimum');
  const base = 'https://update.code.visualstudio.com/';
  const index = await (await request(base + 'api/releases/stable')).json();
  const supported = index.filter(v => stableVersion.test(v) && compare(v, minimum) >= 0 && v.split('.')[0] === minimum.split('.')[0]);
  const releases = [];
  for (let start = 0; start < supported.length; start += 8) {
    const batch = await Promise.all(supported.slice(start, start + 8).map(async version => {
      const response = await request(base + version + '/win32-x64-archive/stable', 'HEAD');
      const date = new Date(response.headers.get('last-modified') || '');
      if (!Number.isFinite(date.getTime())) throw new Error('Missing archive date for ' + version);
      return { version, date };
    }));
    releases.push(...batch);
  }
  console.log(JSON.stringify(selectVersions(releases, minimum, new Date())));
}

module.exports = { selectVersions };
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
