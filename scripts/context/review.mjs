import { execFileSync } from 'node:child_process';

const base = process.argv[2] ?? 'origin/main';
if (!/^[a-zA-Z0-9][\w./-]*$/.test(base)) throw new Error('Expected a base ref');
const changes = execFileSync('git', ['diff', '--name-only', '-z', base, '--'], {
  encoding: 'utf8',
}).split('\0');
const prompts = [
  [
    /^(?:formal\/(?:scheduling|delivery|waiting|breaker)\/|apps\/api\/src\/(?:db\/(?:appointments|schema)\.ts|delivery\/)|apps\/worker\/src\/|packages\/activity\/src\/)/,
    'Protocol verification',
    'Did ordering, atomicity or recovery change? Revisit the relevant TLA+ model and the corresponding race or fault test in docs/engineering/testing.md.',
  ],
  [
    /^(?:formal\/lean\/|apps\/api\/src\/(?:appointments\/domain|care\/billing|access\/access|db\/schema)\.ts|packages\/activity\/src\/)/,
    'Domain verification',
    'Did the inbox, replay, billing or chart access rules change? Compare the Lean assumptions with the implementation tests in docs/engineering/testing.md.',
  ],
  [
    /^apps\/api\/src\/(appointments|care|access|directory)/,
    'Domain and access',
    'Check the glossary, ownership diagram, clinic isolation, lifecycle and rule assertions.',
  ],
  [
    /^apps\/api\/src\/(db|delivery)|^apps\/worker\/|^packages\//,
    'Data and messaging',
    'Review migrations, event compatibility, failure windows and the recovery runbook.',
  ],
  [
    /^apps\/api\/src\/.*(controller|http|dto|directory|consultations|billing|documents|delivery.module)\.ts/,
    'HTTP',
    'Compare authorization, DTOs and errors with the API conventions and labs.',
  ],
  [
    /(package\.json|tsconfig.*\.json|pnpm-workspace.yaml|compose.yaml|^scripts\/|^\.github\/)/,
    'Tooling',
    'Check setup instructions, dependency boundaries and CI commands.',
  ],
];
console.log('## Human context review\n');
for (const [pattern, area, prompt] of prompts) {
  if (changes.some((file) => pattern.test(file))) console.log('- **' + area + '** ' + prompt);
}
console.log(
  '\nExplain policy or ownership changes in an ADR. Generated data cannot establish design intent.',
);
