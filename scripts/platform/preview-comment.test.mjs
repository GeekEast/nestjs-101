import test from 'node:test';
import assert from 'node:assert/strict';
import { updatePreviewComment } from './preview-comment.mjs';
import { discover, publication } from './developer.mjs';
import { directory, environments } from './directory.mjs';
import { readFileSync } from 'node:fs';

const repo = { full_name: 'GeekEast/nestjs-101' };
const revision = 'a'.repeat(40);
const config = { number: '18', revision, zone: 'preview.example.org', mode: 'published' };

function fixture() {
  const pr = {
    number: 18,
    user: { login: 'GeekEast' },
    head: { repo, sha: revision },
    base: { repo, ref: 'main' },
    state: 'open',
    labels: [{ name: 'preview' }, { name: 'preview-ready' }],
  };
  const pages = [[], []];
  const writes = [];
  function api(path, method, body) {
    if (path === 'issues/18/comments?per_page=100') return pages;
    if (path === 'pulls/18') return pr;
    writes.push({ path, method, body });
    if (method === 'POST')
      pages[1].push({ id: 46, user: { login: 'github-actions[bot]', type: 'Bot' }, body });
    else if (method === 'PATCH') pages[1][0].body = body;
    else assert.fail(path);
  }
  const send = (options = {}) => updatePreviewComment({ ...config, ...options }, api);
  return { send, pr, pages, writes };
}

test('Preview discovery, the directory and the published comment agree on all three portal paths', async () => {
  const { send, pr, pages, writes } = fixture();
  send();
  const read = (file) => readFileSync(file, 'utf8');
  const report = await discover(directory(read), 'preview', (tool, args) => {
    assert.equal(tool, 'gh');
    const path = args[1];
    if (path.includes('issues?'))
      return JSON.stringify([[{ number: pr.number, pull_request: {} }]]);
    if (path.endsWith('pulls/18')) return JSON.stringify(pr);
    assert.ok(path.includes('issues/18/comments?'));
    return JSON.stringify(pages);
  });
  assert.deepEqual(report.warnings, []);
  const docs = environments({ read }).split('## PR previews')[1];
  for (const name of ['Patient', 'Clinician', 'Support']) {
    const url = 'https://pr-18.preview.example.org/' + name.toLowerCase();
    assert.equal(report.links.find((link) => link.name === name)?.url, url);
    assert.ok(writes[0].body.includes('[' + name + '](' + url + ')'));
    assert.ok(docs.includes(name));
  }
});

test('publish one clickable comment, ignore imitations and update the bot comment across pages', () => {
  const { send, pr, pages, writes } = fixture();
  pages[0].push({
    id: 2,
    user: { login: 'reviewer', type: 'User' },
    body: '<!-- careflow-private-preview -->\nHello',
  });
  send();
  send();
  assert.equal(writes.length, 1);
  assert.equal(writes[0].method, 'POST');
  assert.ok(writes[0].body.includes('[Open Web](https://pr-18.preview.example.org/)'));
  assert.match(writes[0].body, /\(https:\/\/pr-18\.preview\.example\.org\/docs\)/);
  assert.ok(
    writes[0].body.includes('[Clinician](https://pr-18.preview.example.org/clinician)'),
  );
  assert.ok(writes[0].body.includes('[Patient](https://pr-18.preview.example.org/patient)'));
  assert.match(writes[0].body, /Tailscale/);
  assert.equal(publication(pr, pages.flat()), 'https://pr-18.preview.example.org');
  assert.equal(publication(pr, pages[0]), undefined);
  assert.equal(publication({ ...pr, state: 'closed' }, pages.flat()), undefined);
  assert.equal(publication({ ...pr, number: 19 }, pages.flat()), undefined);
  pr.head.sha = 'b'.repeat(40);
  assert.equal(publication(pr, pages.flat()), undefined);
  pr.labels.pop();
  send({ mode: 'updating', revision: pr.head.sha });
  assert.equal(publication(pr, pages.flat()), undefined);
  assert.doesNotMatch(writes.at(-1).body, /https:/);
  pr.labels.push({ name: 'preview-ready' });
  send({ revision: pr.head.sha });
  assert.match(writes.at(-1).body, /bbbbbbbbbbbb/);
  pr.state = 'closed';
  send({ revision: pr.head.sha, mode: 'retired' });
  assert.equal(writes.length, 4);
  assert.ok(
    writes.slice(1).every((w) => w.path === 'issues/comments/46' && w.method === 'PATCH'),
  );
  assert.doesNotMatch(writes.at(-1).body, /https:/);
});
test('no comment for inactive, untrusted or stale heads and no injection from configuration', () => {
  const { send, pr, writes } = fixture();
  for (const zone of [
    undefined,
    'example.org',
    'preview.example.org/a',
    'preview.example.org)\n@everyone',
  ])
    assert.throws(() => send({ zone }), /PREVIEW_ZONE/);
  send({ mode: 'updating' });
  send({ mode: 'retired' });
  send({ revision: 'b'.repeat(40) });
  pr.head.repo = { full_name: 'outsider/fork' };
  send();
  pr.head.repo = repo;
  pr.labels.pop();
  send();
  pr.labels = [];
  send({ mode: 'retired' });
  pr.state = 'closed';
  send();
  assert.deepEqual(writes, []);
});
test('an old cleanup event cannot hide a reactivated preview', () => {
  const { send, pr, writes } = fixture();
  send();
  send({ mode: 'retired' });
  send({ mode: 'updating' });
  assert.equal(writes.length, 1);
  pr.labels = pr.labels.slice(1);
  send({ mode: 'retired' });
  assert.equal(writes.length, 2);
  assert.doesNotMatch(writes[1].body, /https:/);
});
