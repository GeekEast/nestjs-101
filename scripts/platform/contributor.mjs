// Read-only, shareable summaries. Do not print arbitrary paths, provider output or PR bodies.
import { portals } from '../ci/components.mjs';
import { affected } from '../ci/dev-portals.mjs';
import { select } from '../ci/plan.mjs';
import { checkPreview } from './pr-demo.mjs';

const sha = /^[a-f0-9]{40}$/;
const id = /^[1-9]\d{0,14}$/;
const guide = 'docs/runbooks/developer.md#contributor-journey';
const previews = 'docs/runbooks/private-previews.md#diagnose-and-retire';
const promotion = 'docs/runbooks/dev-delivery.md#promote-and-recover';
const feedback = 'docs/runbooks/release-rehearsal.md#e3--operate-hosted-feedback';
const dependencies = 'docs/runbooks/dev-delivery.md#release-a-portal-that-needs-a-new-api';
const repo = 'repos/GeekEast/nestjs-101/';
const result = (code, state, next, runbook, fields = {}) => ({
  code,
  state,
  ...fields,
  next,
  runbook,
});

export async function diagnoseChange(call) {
  let files;
  try {
    const diff = await call('git', [
      'diff',
      '--name-only',
      '--no-renames',
      '-z',
      'origin/main',
      '--',
    ]);
    const untracked = await call('git', ['ls-files', '--others', '--exclude-standard', '-z']);
    files = [...new Set([...diff.split('\0'), ...untracked.split('\0')].filter(Boolean))];
  } catch {
    return result(
      2,
      'base-unavailable',
      'Fetch origin/main and run from the repository root.',
      guide,
    );
  }
  const { full, needed } = select(files);
  const checks = Object.keys(needed).filter((key) => full || needed[key].length);
  const summary = { files: files.length, checks, portals: affected(files) };
  try {
    await call(process.execPath, ['scripts/context.mjs', '--policy', 'origin/main']);
  } catch {
    return result(
      1,
      'check-context',
      'Run pnpm context:policy origin/main privately. Review and refresh stale context.',
      guide,
      summary,
    );
  }
  return result(
    0,
    'planned',
    files.length
      ? 'Review pnpm context:review origin/main, run focused tests, then pnpm check and pnpm test.'
      : 'Run pnpm exec node --test scripts/platform/contributor.test.mjs, then inspect a change.',
    guide,
    summary,
  );
}

async function github(call, route) {
  return JSON.parse(await call('gh', ['api', '--hostname', 'github.com', repo + route]));
}

export async function diagnosePreview(number, expected, call, context) {
  if (!/^[1-9]\d{0,8}$/.test(number) || (expected !== undefined && !sha.test(expected)))
    throw Error();
  let head;
  try {
    head = await call('gh', [
      'api',
      '--hostname',
      'github.com',
      repo + 'pulls/' + number,
      '--jq',
      '.head.sha',
    ]);
    if (!sha.test(head)) throw Error();
  } catch {
    return result(2, 'pr-unavailable', 'Check the PR number and gh auth status.', previews);
  }
  if (expected && expected !== head)
    return result(1, 'head-changed', 'Review the updated PR before testing.', previews, {
      head,
    });
  try {
    // The shared verifier checks trust, publication, Argo, running digests and races.
    // Its return value is the complete PR description. Never include it in this report.
    await checkPreview(number, head, call, context);
    return result(
      0,
      'verified',
      'Use pnpm dev:links --env preview privately and exercise the affected portal.',
      previews,
      { head },
    );
  } catch (error) {
    if (
      [
        'Head changed',
        'Preview changed during verification',
        'Release changed during verification',
      ].includes(error.message)
    )
      return result(
        1,
        'changed',
        'Recheck the PR and its publication before retrying.',
        previews,
        { head },
      );
    if (error.message === 'No current trusted publication')
      return result(
        1,
        'unpublished',
        'Check PR eligibility, labels, Cloud preflight and Publish private preview.',
        previews,
        { head },
      );
    if (
      /^(Waiting for |Unverified runtime digest|Unexpected (rollout|Argo CD|preview release))/.test(
        error.message,
      )
    )
      return result(
        1,
        'unverified',
        'Inspect the release record, Argo sync and ready Pods. Retry after rollout.',
        previews,
        { head },
      );
    return result(
      2,
      'inspection-unavailable',
      'Check GitHub read access, the selected context and cluster connectivity.',
      previews,
      { head },
    );
  }
}

// Diagnose one GitHub attempt only. A green publisher is not a serving-version check.
function classify(component, run, jobs) {
  const prefix = component === 'api' ? '' : 'portals (' + component + ') / ';
  const byName = new Map();
  for (const job of jobs) {
    if (
      job.run_id !== run.id ||
      job.run_attempt !== run.run_attempt ||
      job.head_sha !== run.head_sha ||
      byName.has(job.name)
    )
      throw Error();
    byName.set(job.name, job);
  }
  const get = (name) => byName.get(prefix + name);
  const answer = (code, state, next, book = promotion) =>
    result(code, state, next, book, {
      component,
      run: run.id,
      attempt: run.run_attempt,
      source: run.head_sha,
    });
  const pending = () =>
    answer(1, 'pending', 'Wait for this component and recheck the same run.');
  const incomplete = () =>
    answer(2, 'incomplete', 'Check component selection and the full attempt in Actions.');
  const publish = get('publish');
  if (!publish) return run.status === 'completed' ? incomplete() : pending();
  if (publish.status !== 'completed') return pending();
  if (publish.conclusion !== 'success')
    return answer(
      1,
      'publish-failed',
      'Inspect the build, registry and dependency steps in Actions.',
    );
  const succeeded = (job, name) =>
    job?.steps?.some((s) => s.name === name && s.conclusion === 'success');
  for (const attempt of ['last', 'retry', 'admit']) {
    const observe = get(attempt + ' / observe');
    const propose = get(attempt + ' / propose');
    if (observe && observe.conclusion !== 'skipped') {
      if (observe.status !== 'completed') return pending();
      if (observe.conclusion !== 'success')
        return answer(
          1,
          'observation-failed',
          'Check the candidate, API pin, Kargo and observer freshness before retrying.',
          feedback,
        );
    }
    if (!propose || propose.conclusion === 'skipped') {
      if (observe?.conclusion === 'success')
        return run.status === 'completed' ? incomplete() : pending();
      continue;
    }
    if (propose.status !== 'completed') return pending();
    if (propose.conclusion !== 'success') {
      if (
        propose.steps?.some(
          (s) => s.name === 'Pin the published release' && s.conclusion === 'failure',
        )
      )
        return answer(
          1,
          'pin-failed',
          'Check intervening main changes, the API pin and admission expiry. Keep the serving version.',
          component === 'api' ? promotion : feedback,
        );
      return answer(
        1,
        'proposal-failed',
        'Inspect the exact promotion PR and its required checks before retrying.',
      );
    }
    if (succeeded(propose, 'Validate and merge the exact promotion')) {
      const refresh = get(attempt + ' / refresh');
      if (
        refresh?.status === 'completed' &&
        ['failure', 'timed_out', 'cancelled'].includes(refresh.conclusion)
      )
        return answer(
          1,
          'refresh-failed',
          'Check pnpm dev:release before retrying the refresh. The pin already merged.',
          'docs/runbooks/dev-delivery.md#private-refresh',
        );
      return answer(
        0,
        'merged',
        'Compare this source with pnpm dev:release on a trusted checkout. Check rollout before smoke tests.',
      );
    }
    if (
      !propose.steps?.some(
        (s) =>
          s.name === 'Validate and merge the exact promotion' && s.conclusion === 'skipped',
      )
    )
      return incomplete();
    return run.status === 'completed'
      ? answer(
          1,
          'no-merge',
          'Compare the selected pin with pnpm dev:release and check retries.',
        )
      : pending();
  }
  if (run.status !== 'completed') return pending();
  if (
    component !== 'api' &&
    get('admit')?.conclusion === 'skipped' &&
    run.conclusion !== 'cancelled' &&
    succeeded(publish, 'Check new dependencies outside the promotion lock')
  )
    return answer(
      1,
      'held',
      'Confirm the dependency hold in the job summary. Verify the pinned API privately before any new dispatch.',
      dependencies,
    );
  return incomplete();
}

export async function diagnosePromotion(component, number, call) {
  if (!['api', ...portals].includes(component) || !id.test(number)) throw Error();
  try {
    const path = 'actions/runs/' + number;
    const run = await github(call, path);
    const workflow = component === 'api' ? 'publish-cloud.yml' : 'publish-web.yml';
    if (
      run.id !== Number(number) ||
      run.path !== '.github/workflows/' + workflow ||
      run.head_branch !== 'main' ||
      !['push', 'workflow_dispatch'].includes(run.event) ||
      !sha.test(run.head_sha) ||
      !Number.isSafeInteger(run.run_attempt) ||
      run.run_attempt < 1
    )
      throw Error();
    const { jobs, total_count } = await github(
      call,
      path + '/attempts/' + run.run_attempt + '/jobs?per_page=100',
    );
    if (!Array.isArray(jobs) || jobs.length !== total_count) throw Error();
    return classify(component, run, jobs);
  } catch {
    return result(
      2,
      'run-unavailable',
      'Check gh auth status and use a complete main publication run for this component.',
      promotion,
    );
  }
}

export async function contributor([task, first, second, ...extra], call, context) {
  if (extra.length) throw Error();
  if (task === 'change' && first === undefined) return diagnoseChange(call);
  if (task === 'preview') return diagnosePreview(first, second, call, context);
  if (task === 'promotion') return diagnosePromotion(first, second, call);
  throw Error();
}
