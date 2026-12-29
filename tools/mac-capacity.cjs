'use strict';

const { execFileSync } = require('node:child_process');
const { appendFileSync } = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');

function decide(job, annotations, attempt, operation) {
  if (!Number.isInteger(attempt) || attempt < 1 || attempt > 4) throw Error('Invalid Mac attempt');
  if (job.status !== 'completed' || !job.labels?.includes('macos-15')) throw Error('Unexpected Mac job');
  if (job.conclusion === 'success' && job.steps?.some(step =>
    step.name === 'Verify publisher migration in a disposable profile' && step.conclusion === 'success') &&
    !job.steps.some(step => ['failure', 'cancelled', 'timed_out'].includes(step.conclusion))) return 'passed';

  // A capacity advisory alone can appear even on a job that actually ran.
  if (!['cancelled', 'failure'].includes(job.conclusion) || job.runner_name || job.runner_id ||
      job.steps?.length || !annotations.some(a =>
        a.message?.includes('The job was not acquired by Runner of type hosted even after multiple attempts'))) {
    throw Error('Mac check did not pass. No confirmed hosted runner allocation failure.');
  }
  if (attempt < 4) return 'retry';
  if (operation !== 'preview') throw Error('A successful Mac test is required for this operation.');
  return 'waived';
}

async function main() {
  const { GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY, ATTEMPT, OPERATION } = process.env;
  const attempt = Number(ATTEMPT);
  function api(path) {
    return JSON.parse(execFileSync('gh', ['api', 'repos/' + GITHUB_REPOSITORY + '/' + path], { encoding: 'utf8' }));
  }
  // Latest jobs includes dependencies reused by a manual rerun of failed jobs.
  const jobs = api('actions/runs/' + GITHUB_RUN_ID + '/jobs?filter=latest&per_page=100').jobs
    .filter(job => job.name.startsWith('Mac attempt ' + attempt + ' ('));
  if (jobs.length !== 1) throw Error('Cannot uniquely identify the Mac job');
  const job = jobs[0];
  const annotations = job.conclusion === 'success' ? [] : api('check-runs/' + job.id + '/annotations');
  const outcome = decide(job, annotations, attempt, OPERATION);
  const message = 'Mac attempt ' + attempt + ' ([job](' + job.html_url + ')) — ' + outcome;
  appendFileSync(GITHUB_STEP_SUMMARY, message + '\n');
  if (outcome === 'retry') {
    const seconds = 30 * 2 ** (attempt - 1);
    console.log('No hosted Mac acquired. Retrying in ' + seconds + ' seconds.');
    await delay(seconds * 1000);
  }
  if (outcome === 'waived') {
    const warning = 'No Mac was available in four attempts. This preview has NO Mac test coverage.';
    console.log('::warning::' + warning);
    appendFileSync(GITHUB_STEP_SUMMARY, warning + '\n');
  }
  appendFileSync(GITHUB_OUTPUT, 'outcome=' + outcome + '\n');
}

module.exports = { decide };
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
