import assert from 'node:assert/strict';
import { stringify } from 'yaml';
import { catalog } from '../context/catalog.mjs';

const repo = 'GeekEast/nestjs-101';
const base = 'https://github.com/' + repo;
const kinds = new Map([
  ['Pod', 'pods'],
  ['Deployment', 'deployments'],
  ['ReplicaSet', 'replicasets'],
  ['Job', 'jobs'],
  ['Service', 'services'],
]);
export const resources = [...kinds.values()].join(',');
const api = ['careflow-api', 'careflow-relay', 'careflow-worker', 'careflow-migrate'];
const web = 'careflow-web';
const identity = ({ name, kind, uid, apiVersion, controller }) => ({
  name,
  kind,
  uid,
  apiVersion,
  controller,
});
const pick = (obj, keys) =>
  Object.fromEntries(keys.map((k) => [k, obj?.[k]]).filter(([, v]) => v !== undefined));

// Reconstruct a small view. Never copy free-form messages, arguments or arbitrary metadata.
export function project(items) {
  const result = Object.fromEntries([...kinds.values()].map((k) => [k, []]));
  for (const { kind, apiVersion, metadata: m, spec = {}, status: s = {} } of items) {
    if (!kinds.has(kind) || m?.namespace !== 'careflow') continue;
    const app =
      spec.template?.metadata?.labels?.app ??
      m.labels?.app ??
      spec.selector?.app ??
      m.labels?.['job-name'] ??
      m.name;
    if (![...api, web].includes(app) || !(m.name === app || m.name.startsWith(app + '-')))
      continue;
    const metadata = {
      ...pick(m, ['name', 'uid', 'namespace', 'creationTimestamp']),
      labels: { app },
      ownerReferences: m.ownerReferences?.map(identity),
    };
    const status = pick(s, [
      'replicas',
      'availableReplicas',
      'readyReplicas',
      'updatedReplicas',
      'unavailableReplicas',
      'succeeded',
      'failed',
      'active',
      'startTime',
      'completionTime',
      'phase',
    ]);
    status.conditions = s.conditions?.map((c) =>
      pick(c, ['type', 'status', 'lastTransitionTime']),
    );
    status.containerStatuses = s.containerStatuses?.map((c) => ({
      ...pick(c, ['name', 'ready', 'restartCount']),
      state: Object.fromEntries(
        Object.entries(c.state ?? {})
          .filter(([key]) => ['running', 'waiting', 'terminated'].includes(key))
          .map(([key, value]) => [
            key,
            pick(value, ['startedAt', 'finishedAt', 'exitCode', 'reason']),
          ]),
      ),
    }));
    const containers = (spec.template?.spec ?? spec).containers?.map(({ name, image }) => ({
      name,
      image: app + (image?.match(/@sha256:[a-f0-9]{64}$/)?.[0] ?? ''),
    }));
    const view =
      kind === 'Pod'
        ? { containers }
        : kind === 'Service'
          ? {
              type: spec.type,
              selector: { app },
              ports: spec.ports?.map((p) => pick(p, ['name', 'port', 'protocol'])),
            }
          : {
              replicas: spec.replicas,
              selector: { matchLabels: { app } },
              template: { metadata: { labels: { app } }, spec: { containers } },
            };
    result[kinds.get(kind)].push({ apiVersion, kind, metadata, spec: view, status });
  }
  return result;
}

export function renderCatalog(source, contract, links, snapshot) {
  assert.ok(
    contract.openapi &&
      contract.paths?.['/appointments'] &&
      contract.paths?.['/waiting-room/join'],
    'Missing cloud API paths',
  );
  const { entities, edges } = catalog(source);
  const endpoints = links.map(({ name, url }) => ({ title: name, url }));
  const yaml = [];
  for (const { ref, file, metadata, kind, name, spec } of entities.values()) {
    const annotations = { ...metadata.annotations };
    const origin = file.startsWith('infra/') ? '' : file.slice(0, file.lastIndexOf('/') + 1);
    const sourceUrl = base + '/tree/main/' + origin;
    const shortcuts = [];
    if (kind === 'Component' || kind === 'System') {
      annotations['backstage.io/source-location'] = 'url:' + sourceUrl;
      annotations['github.com/project-slug'] = repo;
    }
    if (kind === 'Component') {
      annotations['backstage.io/techdocs-entity'] = 'system:default/careflow';
      shortcuts.push(
        { title: 'Source', url: sourceUrl },
        { title: 'GitHub Actions', url: base + '/actions' },
      );
      const imports = edges
        .filter(([from, label]) => from === ref && label === 'imports')
        .map(([, , target]) => target);
      if (imports.length)
        spec.dependsOn = [...new Set([...(spec.dependsOn ?? []), ...imports])];
    }
    if (name === 'careflow-rest') spec.definition = JSON.stringify(contract);
    if (name === 'careflow') {
      annotations['backstage.io/techdocs-ref'] = 'dir:.';
      shortcuts.push(...endpoints);
      if (snapshot.resources) {
        annotations['careflow.dev/captured-at'] = String(snapshot.timestamp);
        annotations['careflow.dev/replicas'] = snapshot.resources.deployments
          .map(
            (d) =>
              d.metadata.name.slice(9) +
              ' ' +
              (d.status.readyReplicas ?? 0) +
              '/' +
              d.spec.replicas,
          )
          .join(' · ');
      }
    }
    if (name === web || name === 'careflow-api') {
      annotations['backstage.io/kubernetes-namespace'] = 'careflow';
      annotations['backstage.io/kubernetes-label-selector'] =
        name === web ? 'app=' + web : 'app in (' + api.join(',') + ')';
      shortcuts.push(
        ...endpoints.filter(
          (l) => l.title === 'Grafana' || (name === web) === (l.title === 'Web'),
        ),
      );
    }
    yaml.push(
      stringify(
        {
          apiVersion: 'backstage.io/v1alpha1',
          kind,
          metadata: {
            ...metadata,
            annotations,
            ...(shortcuts.length ? { links: shortcuts } : {}),
          },
          spec,
        },
        { lineWidth: 0 },
      ),
    );
  }
  return yaml.join('---\n');
}
