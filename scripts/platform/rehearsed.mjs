// Executed from main only. Consume GitHub API metadata for one run attempt, never files from the PR.
// A successful Cloud preflight run may have skipped the kind rehearsal. Print `rehearsed` only when
// this attempt ran it and it succeeded.
import { readFileSync } from 'node:fs';
const name = 'Start private preview and exercise booking, upgrade and recovery';
const { jobs } = JSON.parse(readFileSync(0, 'utf8'));
const successful = (name) => {
  const matches = jobs.filter((job) => job.name === name);
  return matches.length === 1 && matches[0].conclusion === 'success';
};
const steps = jobs
  .filter((job) => job.name === 'cluster')
  .flatMap((job) => job.steps)
  .filter((step) => step.name === name);
if (
  ['offline', 'cluster', 'terraform'].every(successful) &&
  steps.length === 1 &&
  steps[0].conclusion === 'success'
)
  process.stdout.write('rehearsed');
