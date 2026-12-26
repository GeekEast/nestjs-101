// Read-only smart HTTP for a throwaway chart repository on the kind network.
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';

createServer(async (req, res) => {
  // Only the preview rehearsal supplies this synthetic GitHub Enterprise response.
  const pulls = '/repo/.git/pulls.json';
  if (
    req.method === 'GET' &&
    req.url.split('?')[0] === '/api/v3/repos/GeekEast/nestjs-101/pulls' &&
    existsSync(pulls)
  ) {
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(readFileSync(pulls));
    return;
  }
  const list =
    req.method === 'GET' && req.url === '/chart.git/info/refs?service=git-upload-pack';
  if (!list && !(req.method === 'POST' && req.url === '/chart.git/git-upload-pack')) {
    res.writeHead(404).end();
    return;
  }
  const chunks = [];
  for await (const part of req) chunks.push(part);
  const pack = execFileSync(
    'git',
    [
      '-c',
      'safe.directory=/repo/.git',
      'upload-pack',
      '--stateless-rpc',
      ...(list ? ['--advertise-refs'] : []),
      '/repo/.git',
    ],
    { input: Buffer.concat(chunks) },
  );
  res.setHeader(
    'Content-Type',
    'application/x-git-upload-pack-' + (list ? 'advertisement' : 'result'),
  );
  if (list) res.write('001e# service=git-upload-pack\n0000');
  res.end(pack);
}).listen(8080);
