import assert from 'node:assert/strict';
import { parse, parseAllDocuments } from 'yaml';

const root = 'catalog-info.yaml';
const document = (item, file) => {
  assert.equal(item?.apiVersion, 'backstage.io/v1alpha1', file);
  assert.match(item.metadata?.name, /^[a-z][a-z0-9-]{0,62}$/, file);
  assert.ok(item.spec, file + ' needs spec');
  return item;
};

export function catalog({ files, read }) {
  const location = document(parse(read(root)), root);
  assert.equal(location.kind, 'Location');
  assert.ok(
    Array.isArray(location.spec.targets) && location.spec.targets.length,
    'Location needs targets',
  );
  for (const path of files.filter((f) => /^infra\/catalog\/[\w-]+\.yaml$/.test(f))) {
    assert.ok(location.spec.targets.includes('./' + path), 'Unregistered descriptor ' + path);
  }
  const entities = new Map();
  const workspaces = new Map(
    files
      .filter((f) => /^(apps|packages)\/[^/]+\/package\.json$/.test(f))
      .map((f) => [f.slice(0, -'package.json'.length), f]),
  );
  const components = new Map();
  for (const target of location.spec.targets) {
    assert.match(
      target,
      /^\.\/(?:(?:apps|packages)\/[\w-]+\/catalog-info|infra\/catalog\/[\w-]+)\.yaml$/,
    );
    const file = target.slice(2);
    for (const doc of parseAllDocuments(read(file))) {
      if (doc.errors.length) throw doc.errors[0];
      const { kind, metadata, spec } = document(doc.toJS(), file);
      const { name } = metadata;
      const ref = kind.toLowerCase() + ':' + name;
      assert.ok(!entities.has(ref), 'Duplicate catalog reference ' + ref);
      assert.ok(
        ['System', 'Group', 'Resource', 'API', 'Component'].includes(kind),
        file + ' unknown kind',
      );
      if (kind !== 'System') assert.match(spec.type, /^[a-z][a-z-]*$/, ref + ' needs a type');
      if (kind === 'Group') assert.ok(Array.isArray(spec.children), ref + ' needs children');
      if (kind === 'Component' || kind === 'API')
        assert.match(spec.lifecycle, /^[a-z][a-z-]*$/, ref + ' needs lifecycle');
      if (kind === 'API') {
        assert.equal(spec.type, 'openapi');
        const api = parse(spec.definition);
        assert.ok(
          api.openapi && api.info?.title && Object.keys(api.paths).length,
          ref + ' needs an OpenAPI definition',
        );
      }
      if (kind === 'Component') {
        const dir = file.slice(0, -root.length);
        assert.ok(workspaces.has(dir), file + ' has no shipping workspace');
        const pkg = JSON.parse(read(workspaces.get(dir)));
        assert.equal(
          name,
          pkg.name.replace('@careflow/', 'careflow-'),
          file + ' workspace mismatch',
        );
        components.set(pkg.name, ref);
        workspaces.delete(dir);
      }
      entities.set(ref, { ref, kind, name, file, spec, metadata });
    }
  }
  for (const dir of workspaces.keys()) assert.fail('Missing catalog entry for ' + dir + root);
  const edges = [];
  const providers = new Set();
  const valid = (source, target, kind) => {
    assert.ok(
      entities.has(target) && (!kind || entities.get(target).kind === kind),
      source + ' invalid reference ' + target,
    );
  };
  for (const { ref, kind, spec, file } of entities.values()) {
    if (kind === 'Group') continue;
    valid(ref, spec.owner, 'Group');
    if (kind === 'System') continue;
    valid(ref, 'system:' + spec.system, 'System');
    for (const [field, label] of [
      ['dependsOn', 'uses'],
      ['providesApis', 'provides'],
      ['consumesApis', 'consumes'],
    ]) {
      const refs = spec[field] ?? [];
      assert.ok(Array.isArray(refs), ref + ' invalid ' + field);
      for (const value of refs) {
        const target = field === 'dependsOn' ? value : 'api:' + value;
        if (field === 'dependsOn') assert.match(target, /^(resource|component):/);
        else assert.equal(kind, 'Component', ref + ' cannot declare ' + field);
        valid(ref, target, field === 'dependsOn' ? null : 'API');
        if (field === 'providesApis') providers.add(target);
        edges.push([ref, label, target]);
      }
    }
    if (kind === 'Component') {
      const pkg = JSON.parse(read(file.replace(root, 'package.json')));
      for (const name of Object.keys(pkg.dependencies ?? {}).sort()) {
        if (components.has(name)) edges.push([ref, 'imports', components.get(name)]);
      }
    }
  }
  for (const { ref, kind } of entities.values())
    if (kind === 'API') assert.ok(providers.has(ref), ref + ' has no provider');
  return { entities, edges };
}

export function inventory(repo) {
  const { entities } = catalog(repo);
  return [
    '# Software catalog',
    '',
    'Register the [root location](../../catalog-info.yaml) to discover these descriptions. See [entry points](environments.md) and [dependencies](system-dependencies.md).',
    '',
    '| Entity | Type | Owner | System | Lifecycle |',
    '|---|---|---|---|---|',
    ...Array.from(
      entities.values(),
      ({ ref, file, spec }) =>
        '| [' +
        ref +
        '](../../' +
        file +
        ') | ' +
        [spec.type, spec.owner, spec.system, spec.lifecycle].map((x) => x ?? '—').join(' | ') +
        ' |',
    ),
    '',
    'The API release includes HTTP, relay, worker and migrations. The directory API example covers discovery only. Use the running lab’s OpenAPI JSON for the full contract. The integration workspace is test-only.',
  ].join('\n');
}

export function diagram(repo) {
  const { entities, edges } = catalog(repo);
  const ids = new Map();
  const lines = [
    '# System dependencies',
    '',
    '[Catalog](software-catalog.md) · [Build and test dependencies](workspaces.md)',
    '',
    'Arrows show declared runtime relationships and direct production imports. The API entity describes the HTTP contract.',
    '',
    '```mermaid',
    'flowchart LR',
  ];
  for (const { ref, kind, name } of entities.values()) {
    if (['System', 'Group'].includes(kind)) continue;
    const id = 'N' + ids.size;
    ids.set(ref, id);
    lines.push('  ' + id + '["' + name + '"]');
  }
  for (const [source, label, target] of edges) {
    assert.ok(ids.has(source) && ids.has(target), 'Unsupported catalog dependency ' + target);
    lines.push('  ' + ids.get(source) + ' -->|' + label + '| ' + ids.get(target));
  }
  return [...lines, '```'].join('\n');
}
