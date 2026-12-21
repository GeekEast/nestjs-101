// Read-only smart HTTP for a throwaway chart repository on the kind network.
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';

createServer(async (req, res) => {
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
