'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { selectVersions } = require('../tools/editor-versions.cjs');

test('keeps the floor and every patch of recent lines, including a patch on the calendar cutoff', () => {
  const releases = [
    ['1.140.0', '2026-09-01'], ['1.140.1', '2026-09-02'], ['1.141.0', '2026-09-03'],
    ['1.142.0', '2026-09-10'], ['1.142.10', '2026-09-30'], ['1.142.2', '2026-09-15'],
    ['1.150.0', '2026-11-10'],
  ].map(([version, date]) => ({ version, date: new Date(date) }));
  assert.deepEqual(selectVersions(releases, '1.140.0', new Date('2026-11-30')), [
    '1.140.0', '1.142.0', '1.142.2', '1.142.10', '1.150.0',
  ]);
  assert.throws(() => selectVersions(releases, '1.139.0', new Date()), /Minimum editor missing/);
});
