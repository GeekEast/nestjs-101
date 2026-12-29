// Offline only. Retain both private hostnames. Support remains port-forward only.
import { readFileSync } from 'node:fs';
import { parseAllDocuments } from 'yaml';

const routes = new Map([
  ['careflow-dev-web', 'careflow-patient'],
  ['careflow-dev-clinician', 'careflow-clinician'],
]);
const documents = parseAllDocuments(
  readFileSync('infra/tailscale/ingress/services.yaml', 'utf8'),
);
const rendered = [];
for (const doc of documents) {
  const host = doc.getIn(['metadata', 'name']);
  if (!routes.has(host)) continue;
  const path = ['spec', 'defaultBackend', 'service', 'name'];
  if (
    doc.getIn(path) !== 'careflow-web' ||
    doc.getIn(['spec', 'ingressClassName']) !== 'tailscale'
  )
    throw Error('Unexpected Web ingress');
  doc.setIn(path, routes.get(host));
  rendered.push(doc.toString());
  routes.delete(host);
}
if (routes.size) throw Error('Missing private ingress');
process.stdout.write(rendered.join(''));
