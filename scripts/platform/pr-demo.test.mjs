import assert from 'node:assert/strict';
import test from 'node:test';
import { checkPreview, demoBody } from './pr-demo.mjs';

const sha = 'a'.repeat(40);
const repo = { full_name: 'GeekEast/nestjs-101' };
const context = 'arn:aws:eks:ap-southeast-2:123456789012:cluster/careflow-sandbox';

function preview() {
  const pr = {
    number: 42,
    state: 'open',
    user: { login: 'GeekEast' },
    base: { repo, ref: 'main' },
    head: { repo, sha },
    body: 'Intent\n',
    labels: [{ name: 'preview' }, { name: 'preview-ready' }],
  };
  const url = 'https://pr-42.preview.example.org';
  const comment = {
    user: { login: 'github-actions[bot]', type: 'Bot' },
    body:
      '<!-- careflow-private-preview -->\n[Open Web](' +
      url +
      '/) [Open Swagger UI](' +
      url +
      '/docs)\nImage published for `' +
      sha.slice(0, 12) +
      '`.',
  };
  const repository = '123456789012.dkr.ecr.ap-southeast-2.amazonaws.com/careflow-sandbox';
  const app = {
    spec: { sources: [{ helm: { valuesObject: { repository } } }] },
    status: { sync: { status: 'Synced' }, health: { status: 'Healthy' } },
  };
  const pod = (suffix, roles) => ({
    metadata: { labels: { app: 'careflow-pr-42' + suffix } },
    status: {
      conditions: [{ type: 'Ready', status: 'True' }],
      containerStatuses: roles.map((name) => ({
        name,
        ready: true,
        imageID: 'running',
        image: repository + ':preview' + suffix + '-42-' + sha,
      })),
    },
  });
  const items = [pod('', ['api', 'relay', 'worker']), pod('-web', ['web'])];
  const call = (tool, args) => {
    if (tool === 'gh') {
      assert.equal(args[0], 'api');
      return JSON.stringify(args[1].endsWith('pulls/42') ? pr : [[comment]]);
    }
    assert.equal(tool, 'kubectl');
    assert.ok(args.includes(context) && args.includes('get'));
    if (args.includes('argocd')) {
      assert.ok(args.includes('applications.argoproj.io/careflow-pr-42'));
      return JSON.stringify(app);
    }
    assert.ok(
      args.includes('careflow-previews') &&
        args.includes('app in (careflow-pr-42,careflow-pr-42-web)'),
    );
    return JSON.stringify({ items });
  };
  return { pr, comment, app, items, call, check: () => checkPreview('42', sha, call, context) };
}

test('requires the current trusted PR and live Web and backend images at the full SHA', async () => {
  assert.equal(await preview().check(), 'Intent\n');
  for (const modify of [
    (f) => (f.pr.state = 'closed'),
    (f) => (f.pr.head.sha = sha.slice(0, 39) + 'b'),
    (f) => f.pr.labels.pop(),
    (f) => (f.comment.user.type = 'User'),
    (f) => (f.app.status.health.status = 'Progressing'),
    (f) => f.items.pop(),
    (f) => f.items.push(f.items[0]),
    (f) => (f.items[1].metadata.deletionTimestamp = 'now'),
    (f) => (f.items[0].status.conditions[0].status = 'False'),
    (f) => (f.items[1].status.containerStatuses[0].image += '-old'),
    (f) => (f.items[0].status.containerStatuses[0].image = 'careflow:preflight'),
    (f) => (f.items[0].status.containerStatuses[1].imageID = ''),
    (f) => f.items[0].status.containerStatuses.pop(),
  ]) {
    const fixture = preview();
    modify(fixture);
    await assert.rejects(fixture.check);
  }
});

test('detects a push during inspection even when the short SHA is unchanged', async () => {
  const f = preview();
  const race = (tool, args) => {
    if (tool === 'kubectl') f.pr.head.sha = sha.slice(0, 39) + 'b';
    return f.call(tool, args);
  };
  await assert.rejects(checkPreview('42', sha, race, context), /changed during verification/);
});

test('replaces only owned media and recorded SHA, preserving human text and line endings', () => {
  for (const nl of ['\n', '\r\n']) {
    const original = '## Intent' + nl + '- [x] Test  ' + nl;
    const tail = nl + 'Manual note' + nl + '## Review' + nl + 'Keep this';
    const video = demoBody(original, sha, 'video');
    assert.ok(video.startsWith(original));
    assert.ok(video.includes('![](./demo.webm)'));
    const published = video.replace(
      '![](./demo.webm)',
      'https://github.com/user-attachments/assets/example',
    );
    const next = 'b'.repeat(40);
    assert.equal(
      demoBody(published + tail, next, 'pair'),
      demoBody(original, next, 'pair') + tail,
    );
    assert.equal(demoBody(video, sha, 'video'), video);
    const pair = demoBody(original, sha, 'pair');
    assert.equal(demoBody(pair, sha, 'video'), video);
  }
});

test('Screenplay MP4 and Capture WebM can refresh the same Demo without touching human text', () => {
  const prefix = '## Intent\r\nPreserve this line.  ';
  const tail = '\r\nManual note\r\n## Review\r\nKeep this';
  const webm = demoBody(prefix, sha, 'video');
  const mp4 = demoBody(prefix, sha, 'mp4');
  assert.equal(mp4, webm.replace('./demo.webm', './demo.mp4'));
  assert.equal(demoBody(mp4, sha, 'mp4'), mp4);
  assert.equal(demoBody(mp4 + tail, sha, 'video'), webm + tail);
  const next = 'c'.repeat(40);
  const published = mp4.replace(
    '![](./demo.mp4)',
    'https://github.com/user-attachments/assets/example',
  );
  assert.equal(demoBody(published + tail, next, 'mp4'), demoBody(prefix, next, 'mp4') + tail);
  assert.throws(() => demoBody(mp4.replace('demo.mp4', 'private.mp4'), sha, 'mp4'));
  assert.throws(() => demoBody(mp4, sha, '../demo.mp4'));
});

test('never silently overwrites handwritten or malformed evidence', () => {
  const still = demoBody('', sha, 'still');
  for (const body of [
    '## Demo\nManual',
    still + '\n## Demo',
    still.slice(0, -1),
    still.replace('Recorded', '## Other\nRecorded'),
    still.replace('Recorded', 'Keep my notes\nRecorded'),
    still + still,
  ])
    assert.throws(() => demoBody(body, sha, 'video'));
  assert.throws(() => demoBody('', sha.slice(0, 12), 'video'));
});
