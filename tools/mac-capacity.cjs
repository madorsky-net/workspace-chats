'use strict';

const { execFileSync } = require('node:child_process');
const { appendFileSync } = require('node:fs');
const { setTimeout: delay } = require('node:timers/promises');

function decide(job, annotations, attempt, operation) {
  if (!Number.isInteger(attempt) || attempt < 1 || attempt > 4) throw Error('Invalid Mac attempt');
  if (job.status !== 'completed' || !job.labels?.includes('macos-15')) throw Error('Unexpected Mac job');
  if (job.conclusion === 'success' && job.steps?.some(step =>
    step.name === 'Test parent package' && step.conclusion === 'success') &&
    !job.steps.some(step => ['failure', 'cancelled', 'timed_out'].includes(step.conclusion))) return 'passed';

  // A capacity advisory alone can appear even on a job that actually ran.
  if (!['cancelled', 'failure'].includes(job.conclusion) || job.runner_name !== '' || job.runner_id !== 0 ||
      !Array.isArray(job.steps) || job.steps.length || !annotations.some(a =>
        a.message?.includes('The job was not acquired by Runner of type hosted even after multiple attempts'))) {
    throw Error('Mac check did not pass. No confirmed hosted runner allocation failure.');
  }
  if (attempt < 4) return 'retry';
  if (operation !== 'preview') throw Error('A successful Mac test is required for this operation.');
  return 'waived';
}

// Keep failed attempts off both the originating commit and the human actor.
// This ref has a dispatch-only workflow at the already registered marketplace.yml path.
const ref = 'ci/mac-worker-v1';
const revision = '13c2737bca3c242059e30f6f5c41957157aa0d75';

function github(path, body) {
  const args = ['api', '-H', 'X-GitHub-Api-Version: 2026-03-10',
    'repos/' + process.env.GITHUB_REPOSITORY + '/' + path];
  if (body) args.push('--method', 'POST', '--input', '-');
  return JSON.parse(execFileSync('gh', args, {
    input: JSON.stringify(body), encoding: 'utf8', timeout: 45000,
  }));
}

async function gate({ parent, harness, commit, editor, operation }, api, sleep, report) {
  if (api('git/ref/heads/' + ref).object.sha !== revision) throw Error('Unexpected Mac worker branch');
  for (let attempt = 1; attempt <= 4; attempt++) {
    const inputs = { parent, harness, commit, editor, attempt: String(attempt) };
    // Never retry an ambiguous POST or guess which run belongs to this dispatch.
    const { workflow_run_id: id } = api('actions/workflows/marketplace.yml/dispatches', { ref, inputs });
    if (!Number.isSafeInteger(id) || id <= 0) throw Error('Missing Mac dispatch ID');
    const path = 'actions/runs/' + id;
    report('Mac attempt ' + attempt + ' — run ' + id);
    let run;
    do {
      await sleep(15000);
      run = api(path);
      if (run.id !== id || run.head_sha !== revision || run.head_branch !== ref ||
          run.event !== 'workflow_dispatch' || run.actor?.login !== 'github-actions[bot]' ||
          run.run_attempt !== 1 || run.display_title !== 'Mac for run ' + parent + ' attempt ' + attempt) {
        throw Error('Unexpected Mac worker identity or revision');
      }
    } while (run.status !== 'completed');

    const { jobs, total_count } = api(path + '/attempts/1/jobs');
    if (total_count !== 1 || jobs.length !== 1 || jobs[0].name !== 'mac' || jobs[0].run_id !== id) {
      throw Error('Expected one Mac job for this dispatch');
    }
    const job = jobs[0];
    report('[Mac job](' + job.html_url + ') — ' + job.conclusion);
    const annotations = job.conclusion === 'success' ? [] : api('check-runs/' + job.id + '/annotations');
    const outcome = decide(job, annotations, attempt, operation);
    if (outcome === 'passed') {
      if (run.conclusion !== 'success') throw Error('Mac workflow did not pass');
      return outcome;
    }
    if (run.conclusion !== 'failure') throw Error('Unexpected or cancelled Mac workflow');
    if (outcome === 'waived') {
      report('::warning::No hosted Mac acquired in four attempts. This preview lacks Mac coverage.');
      return outcome;
    }
    const seconds = 30 * 2 ** (attempt - 1);
    report('Confirmed allocation failure. Retrying in ' + seconds + ' seconds.');
    await sleep(seconds * 1000);
  }
  throw Error('Missing Mac result');
}

module.exports = { decide, gate, ref, revision };
if (require.main === module) {
  const { GITHUB_RUN_ID: parent, GITHUB_SHA: harness, COMMIT: commit, EDITOR: editor,
    OPERATION: operation, GITHUB_STEP_SUMMARY: summary } = process.env;
  gate({ parent, harness, commit, editor, operation }, github, delay, message => {
    console.log(message);
    appendFileSync(summary, message + '\n\n');
  }).catch(error => { console.error(error); process.exitCode = 1; });
}
