import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';

// This private adapter has no outbound client. The plugin can only list approved
// projections in a host-generated snapshot, even through its proxy routes.
export function startReader() {
  const token = process.env.SNAPSHOT_TOKEN;
  if (!token) throw new Error('Missing local reader token');
  createServer(async (req, res) => {
    const { pathname, searchParams } = new URL(req.url ?? '/', 'http://localhost');
    const route = pathname.match(
      /^\/(api\/v1|apis\/apps\/v1|apis\/batch\/v1)\/(?:namespaces\/careflow\/)?(pods|deployments|replicasets|services|jobs)$/,
    );
    if (req.method !== 'GET' || req.headers.authorization !== 'Bearer ' + token || !route) {
      res.writeHead(403).end();
      return;
    }
    try {
      const { timestamp, resources } = JSON.parse(
        await readFile('/data/workloads.json', 'utf8'),
      );
      if (!resources || Date.now() - timestamp > 15 * 60 * 1000) throw Error();
      const selector = searchParams.get('labelSelector') ?? '';
      const labels = selector.match(/^app in \(([\w,-]+)\)$/)?.[1]?.split(',') ?? [
        selector.replace(/^app==?/, ''),
      ];
      const items = resources[route[2]].filter(
        (item: { metadata: { labels: { app: string } } }) =>
          !selector || labels.includes(item.metadata.labels.app),
      );
      res
        .writeHead(200, { 'Content-Type': 'application/json' })
        .end(JSON.stringify({ apiVersion: 'v1', kind: 'List', metadata: {}, items }));
    } catch {
      res
        .writeHead(503, { 'Content-Type': 'application/json' })
        .end(
          JSON.stringify({
            message: 'Snapshot unavailable or expired. Run pnpm backstage:refresh.',
          }),
        );
    }
  }).listen(7010, '127.0.0.1');
}
