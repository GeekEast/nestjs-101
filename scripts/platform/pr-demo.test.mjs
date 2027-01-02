import assert from 'node:assert/strict';
import test from 'node:test';
import { diagnosePreview } from './contributor.mjs';
import { checkPreview, demoBody } from './pr-demo.mjs';
import { file, marker, serialize } from './preview-record.mjs';

const sha = 'a'.repeat(40);
const repo = { full_name: 'GeekEast/nestjs-101' };
const context = 'arn:aws:eks:ap-southeast-2:123456789012:cluster/careflow-sandbox';

function preview(split = false) {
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
        args.includes(
          split
            ? 'app in (careflow-pr-42,careflow-pr-42-patient,careflow-pr-42-clinician,careflow-pr-42-support)'
            : 'app in (careflow-pr-42,careflow-pr-42-web)',
        ),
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

function recordedPreview(split = false) {
  const f = preview(split);
  const repository = f.app.spec.sources[0].helm.valuesObject.repository;
  const entry = (hash, revision) => ({
    digest: 'sha256:' + hash.repeat(64),
    revision,
    fingerprint: hash.repeat(64),
  });
  const release = {
    number: 42,
    head: sha,
    api: entry('1', 'b'.repeat(40)),
    web: entry('2', sha),
  };
  f.app.metadata = { annotations: { 'careflow.dev/release-head': sha } };
  if (split) {
    delete release.web;
    const web = f.items.pop();
    for (const [i, name] of ['patient', 'clinician', 'support'].entries()) {
      const pod = globalThis.structuredClone(web);
      pod.metadata.labels.app = 'careflow-pr-42-' + name;
      f.items.push(pod);
      release[name] = entry(String(i + 2), sha);
    }
  }
  f.app.spec.sources = Object.keys(release)
    .slice(2)
    .map((key, i) => {
      const digest = release[key].digest;
      const image = repository + '@' + digest;
      const pod = f.items[i];
      pod.spec = {
        containers: pod.status.containerStatuses.map((c) => {
          c.imageID = i ? digest : 'docker-pullable://' + image;
          c.image = image;
          return { name: c.name, image };
        }),
      };
      if (!i) {
        pod.spec.initContainers = ['initialize', 'migrate'].map((name) => ({ name, image }));
        pod.status.initContainerStatuses = pod.spec.initContainers.map((c) => ({
          ...c,
          imageID: image,
          state: { terminated: { exitCode: 0 } },
        }));
      }
      return {
        path: i ? 'infra/web' : 'infra/preview',
        helm: {
          valuesObject: {
            repository,
            number: '42',
            revision: sha,
            ...(split && i ? { portal: key } : {}),
            record: { number: '42', digest },
          },
        },
      };
    });
  let tip = 0;
  const files = new Map([
    [file(42), serialize({ release })],
    [marker(release), ''],
  ]);
  const call = (tool, args) => {
    if (tool === 'gh' && args[1].endsWith('/git/ref/heads/preview-state'))
      return JSON.stringify({ object: { sha: String(++tip).repeat(40) } });
    if (tool === 'gh' && args[1].includes('/contents/')) {
      const [path, ref] = args[1].split('/contents/')[1].split('?ref=');
      assert.equal(ref, String(tip).repeat(40));
      if (!files.has(path)) throw Error('Missing file');
      return JSON.stringify({
        type: 'file',
        path,
        encoding: 'base64',
        content: Buffer.from(files.get(path)).toString('base64'),
      });
    }
    return f.call(tool, args);
  };
  return { ...f, files, release, call, check: () => checkPreview('42', sha, call, context) };
}

test('the contributor check shares the split Preview gate but never returns PR or cluster data', async () => {
  const f = recordedPreview(true);
  f.pr.body = 'private.example.invalid';
  const call = (tool, args) => (args.includes('--jq') ? sha : f.call(tool, args));
  const inspect = () => diagnosePreview('42', sha, call, context);
  const verified = await inspect();
  assert.equal(verified.state, 'verified');
  assert.equal(verified.head, sha);
  assert.doesNotMatch(JSON.stringify(verified), /example|arn:|amazonaws|https?:|123456789012/);
  f.items[3].status.containerStatuses[0].imageID = f.release.patient.digest;
  assert.equal((await inspect()).state, 'unverified');
  f.pr.state = 'closed';
  assert.equal((await inspect()).state, 'unpublished');
});

test('a split preview must match all three recorded UI digests before a demo', async () => {
  const f = recordedPreview(true);
  await f.check();
  f.items[3].status.containerStatuses[0].imageID = f.release.patient.digest;
  await assert.rejects(f.check);
});

test('a current release can reuse an earlier API build while unrelated state writes continue', async () => {
  assert.equal(await recordedPreview().check(), 'Intent\n');
});

test('record mode rejects stale or partial evidence without falling back to head tags', async () => {
  for (const modify of [
    (f) => f.files.delete(file(42)),
    (f) => f.files.set(file(42), '{'),
    (f) => f.files.set(file(42), serialize({ release: { ...f.release, number: 43 } })),
    (f) =>
      f.files.set(
        file(42),
        serialize({ release: { ...f.release, head: sha.slice(0, 39) + 'c' } }),
      ),
    (f) => f.files.delete(marker(f.release)),
    (f) => f.files.set(marker(f.release), 'bad marker'),
    (f) => delete f.app.metadata.annotations['careflow.dev/release-head'],
    (f) => (f.app.metadata.annotations['careflow.dev/release-head'] = 'b'.repeat(40)),
    (f) => (f.app.spec.sources[1].helm.valuesObject.record.digest = f.release.api.digest),
    (f) => (f.app.spec.sources[0].helm.valuesObject.record.number = '41'),
    (f) => (f.items[1].spec.containers[0].image = 'wrong'),
    (f) => (f.items[1].status.containerStatuses[0].imageID = f.release.api.digest),
    (f) => (f.items[0].status.containerStatuses[1].imageID = 'other@' + f.release.api.digest),
    (f) => (f.items[0].status.containerStatuses[2].imageID = 'containerd://unknown'),
    (f) => (f.items[0].status.initContainerStatuses[0].imageID = f.release.web.digest),
    (f) => (f.items[0].status.initContainerStatuses[1].state.terminated.exitCode = 1),
  ]) {
    const f = recordedPreview();
    modify(f);
    await assert.rejects(f.check);
  }
});

test('a different release for the same head during Pod inspection invalidates the demo', async () => {
  const f = recordedPreview();
  const call = (tool, args) => {
    if (tool === 'kubectl' && args.includes('pods')) {
      f.release.api.revision = sha;
      f.files.set(file(42), serialize({ release: f.release }));
    }
    return f.call(tool, args);
  };
  await assert.rejects(checkPreview('42', sha, call, context), /Release changed/);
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

test('MP4 and WebM can refresh the same Demo without touching human text', () => {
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
