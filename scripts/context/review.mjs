import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { roadmap, roadmapSummary } from './roadmap.mjs';

const base = process.argv[2] ?? 'origin/main';
if (!/^[a-zA-Z0-9][\w./-]*$/.test(base)) throw new Error('Expected a base ref');
const changes = execFileSync('git', ['diff', '--name-only', '-z', base, '--'], {
  encoding: 'utf8',
}).split('\0');
const prompts = [
  [
    /^(?:apps\/(?:api|web)\/(?:src|test)\/|docs\/(?:decisions\/\d{4}-|product\/roadmap\.md|domain\/rules\.yaml|design-handoff\/)|packages\/(?:contracts|ui)\/src\/|test\/|scripts\/(?:ci|platform)\/|\.github\/workflows\/)/,
    'Product, Engineering and Design & UX roadmap',
    'Check affected milestones and E/D findings in docs/product/roadmap.md. Update evidence, outstanding acceptance checks and the related ADR status. Keep proposed work separate from verified delivery.',
  ],
  [
    /^(apps\/web\/|packages\/ui\/|playwright\.config\.mjs)/,
    'Design system',
    'Check docs/engineering/design-system.md. Exercise affected stories, keyboard behaviour and mobile layouts. Review visual changes before updating snapshots.',
  ],
  [
    /catalog-info\.yaml$|^infra\/(catalog|(?:argocd-dashboard|workflows)\/ingress|tailscale\/ingress|observe\/compose)|^scripts\/platform\/(directory|developer)\.mjs|^apps\/[^/]+\/package\.json/,
    'Developer directory',
    'Review ownership, runtime edges and access paths. Run pnpm context:sync. Keep live addresses out of generated pages.',
  ],
  [
    /^(?:formal\/(?:scheduling|delivery|waiting|breaker|preview)\/|scripts\/platform\/preview-(?:record|shadow)\.mjs$|apps\/api\/src\/(?:db\/(?:appointments|schema)\.ts|delivery\/|cloud\/))/,
    'Protocol verification',
    'Did ordering, atomicity or recovery change? Revisit the relevant TLA+ model and the corresponding race or fault test in docs/engineering/testing.md.',
  ],
  [
    /^(?:formal\/lean\/|apps\/api\/src\/(?:appointments\/domain|care\/billing|access\/access|db\/schema|delivery\/relay|cloud\/delivery)\.ts)/,
    'Domain verification',
    'Did the inbox, replay, billing or chart access rules change? Compare the Lean assumptions with the implementation tests in docs/engineering/testing.md.',
  ],
  [
    /^apps\/api\/src\/(appointments|care|access|directory)/,
    'Domain and access',
    'Check the glossary, ownership diagram, clinic isolation, lifecycle and rule assertions.',
  ],
  [
    /^apps\/api\/src\/(db|delivery|cloud)|^packages\//,
    'Data and messaging',
    'Review migrations, event compatibility, failure windows and the recovery runbook.',
  ],
  [
    /^apps\/api\/src\/.*(controller|http|dto|directory|consultations|billing|documents|delivery.module)\.ts/,
    'HTTP',
    'Compare authorization, DTOs and errors with the API conventions and labs.',
  ],
  [
    /(^infra\/|^Dockerfile|package\.json|tsconfig.*\.json|pnpm-workspace.yaml|compose.yaml|^scripts\/|^\.github\/)/,
    'Tooling',
    'Check setup instructions, dependency boundaries and CI commands.',
  ],
];
console.log('## Human context review\n');
if (changes.includes(roadmap) && existsSync(roadmap)) {
  console.log(roadmapSummary(readFileSync(roadmap, 'utf8')) + '\n');
}
for (const [pattern, area, prompt] of prompts) {
  if (changes.some((file) => pattern.test(file))) console.log('- **' + area + '** ' + prompt);
}
console.log(
  '\nExplain policy or ownership changes in an ADR. Generated data cannot establish design intent.',
);
