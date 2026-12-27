'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { selectVersions, matrix, updateMinimum } = require('../tools/editor-versions.cjs');

const release = (version, date) => ({ version, date: new Date(date) });

test('28 December window gives 8/1/1 previews and 13/1/13 stable with the same minimum', () => {
  const versions = ['1.144.1', '1.145.0', '1.145.1', '1.145.2', '1.145.3', '1.146.0', '1.147.0',
    '1.148.0', '1.149.0', '1.149.1', '1.150.0', '1.151.0', '1.151.1'];
  const input = versions.map(v => release(v, '2026-11-01'));
  input.push(release('1.144.0', '2026-10-27'), release('1.140.0', '2026-09-30'));
  const plan = selectVersions(input.reverse(), new Date('2026-12-28'));
  assert.equal(plan.cutoff, '2026-10-28');
  assert.equal(plan.minimum, '1.144.1');
  assert.equal(plan.latest, '1.151.1');
  assert.deepEqual(plan.preview, {
    windows: ['1.144.1', '1.145.3', '1.146.0', '1.147.0', '1.148.0', '1.149.1', '1.150.0', '1.151.1'],
    macos: ['1.151.1'], linux: ['1.151.1'],
  });
  assert.deepEqual(plan.stable, { windows: versions, linux: versions, macos: ['1.151.1'] });
  for (const [stage, count] of [['preview', 10], ['stable', 27]]) {
    const jobs = matrix(plan, stage);
    assert.equal(jobs.length, count);
    for (const [platform, expected] of Object.entries(plan[stage])) {
      assert.deepEqual(jobs.filter(j => j.os === platform).map(j => j.editor), expected);
    }
    for (const job of jobs) assert.equal(job.runner, { windows: 'windows-latest', macos: 'macos-15', linux: 'ubuntu-latest' }[job.os]);
    assert.equal(new Set(jobs.map(j => j.os + j.editor)).size, count);
  }
});

test('inclusive UTC cutoff rolls by patch across years, clamps month ends and handles a single release', () => {
  const dates = [release('1.9.10', '2027-01-02'), release('1.9.2', '2026-12-31'), release('1.10.0', '2027-02-01')];
  const first = selectVersions(dates, new Date('2027-02-28'));
  assert.equal(first.cutoff, '2026-12-28');
  assert.equal(first.minimum, '1.9.2');
  assert.deepEqual(first.preview.windows, ['1.9.10', '1.10.0']);
  assert.deepEqual(first.preview.linux, ['1.10.0']);
  assert.deepEqual(first.preview.macos, ['1.10.0']);
  const next = selectVersions(dates, new Date('2027-03-01'));
  assert.equal(next.minimum, '1.9.10');
  assert.deepEqual(next.stable.windows, ['1.9.10', '1.10.0']);
  const single = selectVersions([release('1.9.2', '2024-02-29')], new Date('2024-04-30T23:59:00Z'));
  assert.equal(single.cutoff, '2024-02-29');
  assert.equal(matrix(single, 'preview').length, 3);
  assert.equal(matrix(single, 'stable').length, 3);
});

test('reject empty or invalid release data and unknown stages', () => {
  const now = new Date('2026-12-28');
  assert.throws(() => selectVersions([], now), /No stable/);
  assert.throws(() => selectVersions([release('1.0.0', '2026-10-01')], now), /No stable/);
  assert.throws(() => selectVersions([release('1.0.0', 'unknown')], now), /Invalid/);
  assert.throws(() => matrix({}, 'draft'), /Choose/);
});

test('refresh the local minimum without reformatting or changing the extension version', t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-versions-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'package.json');
  const source = '{"version":"1.0.0", "engines": { "vscode": "^1.0.0" }}\n';
  fs.writeFileSync(file, source);
  updateMinimum(file, '1.2.3');
  updateMinimum(file, '1.2.3');
  assert.equal(fs.readFileSync(file, 'utf8'), source.replace('^1.0.0', '^1.2.3'));
});
