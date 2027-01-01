// Check a Bazel execution log for the compiles and tests that must really have run, and for the
// configuration files that must be among their inputs.
import { readFileSync } from 'node:fs';

// Listed by hand. Deriving this from the log or a wildcard would hide a target that disappeared.
export const expected = {
  TsProject: [
    '//apps/api:api',
    '//packages/api-client:api-client',
    '//packages/contracts:contracts',
    '//packages/ui:ui',
  ],
  TsProjectCheck: ['//apps/web:types', '//packages/api-client:usage', '//packages/ui:stories'],
  Vite: ['//apps/web:web', '//apps/web:patient', '//apps/web:clinician', '//apps/web:support'],
  TestRunner: [
    '//apps/api:availability_property_test',
    '//apps/api:domain_property_test',
    '//apps/api:domain_test',
    '//apps/api:edges_test',
    '//apps/api:http_test',
    '//apps/api:openapi_test',
    '//apps/api:signals_test',
    '//apps/web:booking_test',
    '//apps/web:types_typecheck_test',
    '//packages/api-client:browser_test',
    '//packages/api-client:usage_typecheck_test',
    '//packages/ui:stories_typecheck_test',
  ],
};

// Configuration that a tool finds by itself. Undeclared, an edit would reuse a stale result.
export const configuration = Object.fromEntries(
  expected.Vite.map((label) => [label, ['apps/web/tsconfig.json', 'tsconfig.base.json']]),
);

export function actionsFromLog(log) {
  // The log is a sequence of indented JSON objects without separators.
  return JSON.parse('[' + log.replaceAll(/^\}\s*\{/gm, '},{') + ']');
}

export function notExecuted(log) {
  const actions = actionsFromLog(log);
  const failures = [];
  for (const [mnemonic, labels] of Object.entries(expected)) {
    for (const label of labels) {
      const runs = actions.filter((a) => a.mnemonic === mnemonic && a.targetLabel === label);
      if (!runs.length) failures.push(mnemonic + ' did not run for ' + label);
      else if (runs.some((a) => a.cacheHit))
        failures.push(mnemonic + ' came from a cache for ' + label);
      for (const file of configuration[label] ?? [])
        if (runs.some((a) => !a.inputs?.some((input) => input.path.endsWith('/bin/' + file))))
          failures.push(mnemonic + ' does not declare ' + file + ' for ' + label);
    }
  }
  return failures;
}

if (import.meta.main) {
  const failures = notExecuted(readFileSync(process.argv[2], 'utf8'));
  if (failures.length) {
    console.error(failures.join('\n'));
    process.exitCode = 1;
  } else console.log('Every expected compile and test ran without a cached result.');
}
