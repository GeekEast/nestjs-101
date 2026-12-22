// Executed from main only. Consume GitHub API metadata, never files from the PR.
import { readFileSync } from 'node:fs';
const repository = 'GeekEast/nestjs-101';
const revision = process.env.REVISION;
if (!/^[a-f0-9]{40}$/.test(revision)) throw Error('Invalid revision');
const eligible = JSON.parse(readFileSync(0, 'utf8')).filter(
  (pr) =>
    pr.state === 'open' &&
    pr.user.login === 'GeekEast' &&
    pr.base.repo.full_name === repository &&
    pr.base.ref === 'main' &&
    pr.head.repo?.full_name === repository &&
    pr.head.sha === revision &&
    pr.labels.some((l) => l.name === 'preview') &&
    Number.isSafeInteger(pr.number) &&
    /^[1-9][0-9]{0,8}$/.test(String(pr.number)),
);
if (eligible.length === 1) process.stdout.write(String(eligible[0].number));
