'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { decide } = require('../tools/mac-capacity.cjs');

const idle = { status: 'completed', labels: ['macos-15'], conclusion: 'cancelled',
  runner_id: 0, runner_name: '', steps: [] };
const missed = [{ message: 'The job was not acquired by Runner of type hosted even after multiple attempts' }];
const migration = { name: 'Verify publisher migration in a disposable profile', conclusion: 'success' };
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
    { runner_id: 1 }, { runner_name: 'Mac' }, { steps: [migration] }, { labels: ['ubuntu-latest'] },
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
