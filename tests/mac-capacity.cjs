'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { decide, gate, ref, revision } = require('../tools/mac-capacity.cjs');

const idle = { status: 'completed', labels: ['macos-15'], conclusion: 'cancelled',
  runner_id: 0, runner_name: '', steps: [] };
const missed = [{ message: 'The job was not acquired by Runner of type hosted even after multiple attempts' }];
const migration = { name: 'Test parent package', conclusion: 'success' };
const passed = { ...idle, conclusion: 'success', runner_id: 123, steps: [migration] };

test('only confirmed missed allocations get three retries and a preview-only waiver', () => {
  for (const operation of ['stable', 'preview', 'check']) {
    for (let n = 1; n <= 3; n++) assert.equal(decide(idle, missed, n, operation), 'retry');
    assert.equal(decide(passed, [], 4, operation), 'passed');
    if (operation === 'preview') assert.equal(decide(idle, missed, 4, operation), 'waived');
    else assert.throws(() => decide(idle, missed, 4, operation), /required/);
  }
  assert.throws(() => decide(idle, missed, 5, 'preview'));
});

test('manual cancellation, a capacity notice alone and uncertain results fail closed', () => {
  for (const notes of [[], [{ message: 'Due to capacity constraints, jobs may experience longer queue times.' }]]) {
    assert.throws(() => decide(idle, notes, 1, 'preview'));
  }
  for (const patch of [
    { runner_id: 1 }, { runner_id: undefined }, { steps: undefined }, { runner_name: 'Mac' }, { steps: [migration] }, { labels: ['ubuntu-latest'] },
    { status: 'queued' }, { conclusion: 'timed_out' }, { conclusion: 'success' },
  ]) assert.throws(() => decide({ ...idle, ...patch }, missed, 4, 'preview'));
});

test('a test or post-job failure cannot turn green through continue-on-error', () => {
  for (const conclusion of ['success', 'failure', 'cancelled']) {
    for (const steps of [[{ ...migration, conclusion: 'failure' }], [migration, { conclusion: 'failure' }]]) {
      assert.throws(() => decide({ ...passed, conclusion, steps }, missed, 1, 'preview'));
    }
  }
});

const request = { parent: '52461087357', harness: 'a'.repeat(40), commit: 'b'.repeat(40),
  editor: '1.151.1', operation: 'preview' };

function fixture(results, patch = {}) {
  const waits = [], dispatches = [];
  function api(path, body) {
    if (path === 'git/ref/heads/' + ref) return { object: { sha: revision } };
    if (body) {
      assert.equal(path, 'actions/workflows/marketplace.yml/dispatches');
      assert.equal(body.ref, ref);
      dispatches.push(body.inputs);
      return { workflow_run_id: dispatches.length };
    }
    const id = dispatches.length, job = results[id - 1];
    if (path === 'actions/runs/' + id) return {
      id, status: 'completed', conclusion: job.conclusion === 'success' ? 'success' : 'failure',
      actor: { login: 'github-actions[bot]' }, event: 'workflow_dispatch', run_attempt: 1,
      display_title: 'Mac for run ' + request.parent + ' attempt ' + id,
      head_sha: revision, head_branch: ref, ...patch,
    };
    if (path === 'actions/runs/' + id + '/attempts/1/jobs') {
      return { total_count: 1, jobs: [{ ...job, run_id: id, name: 'mac', id: 900 + id }] };
    }
    assert.equal(path, 'check-runs/' + (900 + id) + '/annotations');
    return missed;
  }
  return { waits, dispatches, run: (operation = 'preview') => gate({ ...request, operation },
    api, async ms => waits.push(ms), () => {}) };
}

test('replay #194 with an unassigned worker followed by success for the same parent artifact', async () => {
  const f = fixture([idle, passed]);
  assert.equal(await f.run('stable'), 'passed');
  assert.deepEqual(f.waits, [15000, 30000, 15000]);
  const { parent, harness, commit, editor } = request;
  assert.deepEqual(f.dispatches, ['1', '2'].map(attempt => ({ parent, harness, commit, editor, attempt })));
});

test('exhaustion warns on preview only and never dispatches a fifth worker', async () => {
  const f = fixture(Array(4).fill(idle));
  assert.equal(await f.run(), 'waived');
  assert.deepEqual(f.waits.filter(ms => ms > 15000), [30000, 60000, 120000]);
  await assert.rejects(fixture(Array(4).fill(idle)).run('stable'), /required/);
});

test('wrong worker, rerun, cancellation and red tests all fail without another dispatch', async () => {
  for (const patch of [{ head_sha: 'other' }, { actor: { login: 'owner' } },
    { display_title: 'other' }, { run_attempt: 2 }, { conclusion: 'cancelled' }]) {
    const f = fixture([passed], patch);
    await assert.rejects(f.run());
    assert.equal(f.dispatches.length, 1);
  }
  const f = fixture([{ ...passed, conclusion: 'failure' }]);
  await assert.rejects(f.run(), /did not pass/);
  assert.equal(f.dispatches.length, 1);
});
