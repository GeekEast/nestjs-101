// Decide which expensive checks a pull request needs. The path rules below decide. With --graph the
// Bazel graph audits them. Checks that are not named here always run.
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';

export const checks = {
  browser: 'Component gallery and browser tests',
  cluster: 'kind preview rehearsal and image checks',
  terraform: 'Terraform mock plans',
  bazel: 'Bazel build, image packaging and offline rerun',
};
const all = Object.keys(checks);

// The first match wins. A file that no rule matches runs every check, so a new kind of file is
// safe before it is fast. An empty list means the checks that always run cover the file.
export const rules = [
  // pnpm check validates documentation and runs the tests of these scripts.
  [/^docs\/|^[^/]+\.md$|^scripts\/(context|agent-hooks)\/|^scripts\/context\.mjs$/, []],
  // The integration suite, the models and the proofs run on every change. The test manifest has
  // no rule, because the API image installs from it.
  [/^test\/.*\.ts$|^formal\//, []],
  [/^scripts\/bazel\/(image\.mjs|install\.sh|release\.sh|timing\.mjs)$/, ['cluster', 'bazel']],
  [/^scripts\/bazel\//, ['bazel']],
  // Test both sides of portal compatibility, including the browser API reference.
  [/^(apps\/api\/openapi|infra\/web\/required-api)\.json$/, ['browser', 'cluster', 'bazel']],
  [/^infra\//, ['cluster', 'terraform']],
  // The optional pnpm comparison imports the Web asset contract from here too.
  [/^scripts\/platform\//, ['cluster', 'terraform', 'bazel']],
  [/^(Dockerfile|\.dockerignore)$/, ['cluster', 'bazel']],
  // Browser specifications and the gallery are tested in a browser and stay out of both images.
  [/^playwright\.config\.mjs$|^apps\/web\/test\//, ['browser']],
  [/^packages\/ui\/(stories|\.storybook)\//, ['browser', 'bazel']],
  [/^(apps\/web|packages\/ui|packages\/api-client)\//, ['browser', 'cluster', 'bazel']],
  [/^(apps\/api|packages\/contracts)\//, ['cluster', 'bazel']],
  [/^(pnpm-lock\.yaml|tsconfig\.base\.json)$/, ['browser', 'cluster', 'bazel']],
];

// Why every check runs whatever changed. The preview label asks for a fully checked head.
export function forced({ base, labels, variable }) {
  if (variable === 'true') return 'the CAREFLOW_FULL_CI variable is set';
  if (labels?.includes('preview')) return 'the pull request has the preview label';
  if (!base) return 'this is not a pull request';
}

// Map each check to the changed files that need it. `full` explains why every check runs.
export function select(files, full) {
  const needed = Object.fromEntries(all.map((check) => [check, []]));
  for (const file of files) {
    const rule = rules.find(([pattern]) => pattern.test(file));
    if (!rule) full ??= 'no rule covers `' + file + '`';
    for (const check of rule?.[1] ?? []) needed[check].push(file);
  }
  return { full, needed };
}

// What the build graph says a changed target feeds.
function feeds(label) {
  const [, pkg, name = pkg.split('/').at(-1)] = label.match(/^\/\/([^:]*)(?::(.*))?$/);
  return [
    'bazel',
    ...(/^(apps\/web|packages\/ui|packages\/api-client)$/.test(pkg) ? ['browser'] : []),
    ...([
      'apps/api:api',
      'apps/web:web',
      'apps/web:patient',
      'apps/web:clinician',
      'apps/web:support',
    ].includes(pkg + ':' + name)
      ? ['cluster']
      : []),
  ];
}

// List the checks that the graph needs and the rules would skip.
export function audit({ full, needed }, labels) {
  if (full) return [];
  const gaps = [];
  for (const check of all) {
    const label = labels.find((l) => feeds(l).includes(check));
    if (label && !needed[check].length)
      gaps.push(checks[check] + ' would be skipped, yet `' + label + '` changed');
  }
  return gaps;
}

export function report({ full, needed }, base) {
  const lines = ['### Selected checks', ''];
  if (full) lines.push('Every check runs because ' + full + '.', '');
  else lines.push('Compared with `' + base.slice(0, 7) + '`. Other checks always run.', '');
  lines.push('| Check | Decision | Changed files that need it |', '|---|---|---|');
  for (const check of all) {
    const files = needed[check].map((file) => '`' + file + '`');
    const shown = files.slice(0, 3).join(', ') + (files.length > 3 ? ' and more' : '');
    const decision = full || files.length ? 'run' : 'skip';
    lines.push('| ' + checks[check] + ' | ' + decision + ' | ' + (shown || 'none') + ' |');
  }
  return lines.join('\n') + '\n';
}

if (import.meta.main) {
  const base = process.env.BASE;
  let full = forced({
    base,
    labels: JSON.parse(process.env.LABELS || 'null'),
    variable: process.env.CAREFLOW_FULL_CI,
  });
  let files = [];
  if (!full)
    try {
      // Without rename detection a moved file counts at both its old and its new path.
      const diff = execFileSync('git', ['diff', '--name-only', '--no-renames', base, 'HEAD']);
      files = diff.toString().split('\n').filter(Boolean);
    } catch {
      full = 'the base commit is not available';
    }
  const plan = select(files, full);
  console.log(report(plan, base));
  if (process.env.GITHUB_OUTPUT)
    for (const check of all)
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        check + '=' + Boolean(plan.full || plan.needed[check].length) + '\n',
      );

  // A change that runs every check still gets its targets listed.
  if (process.argv.includes('--graph') && base) {
    const started = Date.now();
    const labels = execFileSync(
      'target-determinator',
      ['-bazel', 'bazelisk', '-targets', '//apps/... + //packages/...', base],
      { maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'inherit'] },
    )
      .toString()
      .split('\n')
      .filter((line) => line.startsWith('//'));
    const seconds = Math.round((Date.now() - started) / 1000);
    const named = labels.filter((label) => !label.includes('node_modules'));
    console.log('### Build graph\n');
    console.log(
      'Changed Bazel targets: ' + labels.length + '. The analysis took ' + seconds + ' s.\n',
    );
    for (const label of named.slice(0, 40)) console.log('- `' + label + '`');
    const gaps = audit(plan, labels);
    if (gaps.length) {
      console.log('\n**The path rules in `scripts/ci/plan.mjs` miss a dependency.**\n');
      for (const gap of gaps) console.log('- ' + gap);
      process.exitCode = 1;
    } else console.log('\nThe path rules run every check that these targets feed.');
  }
}
