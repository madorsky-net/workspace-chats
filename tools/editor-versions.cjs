'use strict';

const fs = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');
const manifest = require.resolve('../package.json');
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

function selectVersions(releases, now) {
  const cutoff = twoMonthsAgo(now);
  const versions = new Set();
  for (const { version, date } of releases) {
    if (!stableVersion.test(version) || !Number.isFinite(date?.getTime())) throw Error('Invalid release: ' + version);
    if (date >= cutoff && date <= now) versions.add(version);
  }
  const all = [...versions].sort(compare);
  if (!all.length) throw Error('No stable VS Code releases in the support window');
  const minors = new Map();
  for (const version of all) minors.set(version.slice(0, version.lastIndexOf('.')), version);
  const windows = [...minors.values()];
  const recent = windows.slice(-3);
  return {
    cutoff: cutoff.toISOString().slice(0, 10), asOf: now.toISOString().slice(0, 10),
    minimum: all[0], latest: all.at(-1),
    preview: { windows, macos: recent, linux: recent },
    stable: { windows: all, macos: all, linux: all },
  };
}

function matrix(plan, stage) {
  if (!['preview', 'stable'].includes(stage)) throw Error('Choose preview or stable');
  const runners = { windows: 'windows-latest', macos: 'macos-15', linux: 'ubuntu-latest' };
  return Object.entries(plan[stage]).flatMap(([os, versions]) =>
    versions.map(editor => ({ os, editor, runner: runners[os] })));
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

async function discover(minimum) {
  const base = 'https://update.code.visualstudio.com/';
  const index = await (await request(base + 'api/releases/stable')).json();
  // The last reviewed minimum bounds archive lookups. It gets no exemption from the cutoff.
  const supported = index.filter(v => stableVersion.test(v) && compare(v, minimum) >= 0 && v.split('.')[0] === minimum.split('.')[0]);
  if (!supported.includes(minimum)) throw Error('Source minimum missing from stable release index');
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
  return selectVersions(releases, new Date());
}

function updateMinimum(file, version) {
  const text = fs.readFileSync(file, 'utf8');
  const previous = JSON.parse(text).engines.vscode;
  const match = /("engines"\s*:\s*\{\s*"vscode"\s*:\s*")\^\d+\.\d+\.\d+"/;
  if (!stableVersion.test(version) || !match.test(text)) throw Error('Expected a caret editor minimum');
  if (previous !== '^' + version) fs.writeFileSync(file, text.replace(match, '$1^' + version + '"'));
}

async function main(args) {
  if (args.length > 1 || (args.length && !['--write-minimum', '--preview', '--stable'].includes(args[0]))) {
    throw Error('Usage: node tools/editor-versions.cjs [--write-minimum | --preview | --stable]');
  }
  const range = require(manifest).engines.vscode;
  const minimum = range.slice(1);
  if (range[0] !== '^' || !stableVersion.test(minimum)) throw Error('Expected a caret editor minimum');
  const plan = await discover(minimum);
  if (args[0] === '--write-minimum') updateMinimum(manifest, plan.minimum);
  if (args[0] === '--preview' || args[0] === '--stable') {
    const jobs = matrix(plan, args[0].slice(2));
    console.log(JSON.stringify({ ...plan, jobs }));
  } else console.log(JSON.stringify({ sourceMinimum: minimum, ...plan }, null, 2));
}

module.exports = { selectVersions, matrix, updateMinimum };
if (require.main === module) main(process.argv.slice(2)).catch(error => { console.error(error); process.exitCode = 1; });
