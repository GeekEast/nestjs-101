import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { globSync, readFileSync, writeFileSync } from 'node:fs';
import { posix } from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import { portals } from '../ci/components.mjs';
import {
  checkOperations,
  pinnedRequirements,
  requirementsFile,
  supports,
} from './dev-compatibility.mjs';
import { targets } from './dev-promotion.mjs';

const root = 'apps/web/src/';
const schema = 'apps/api/openapi.json';
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const method = /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|TRACE)$/;

// The same operation can be optional at one call site and required at another.
// Only these readers retry a missing operation against a tested legacy endpoint.
const legacy = new Map([
  ['portal-core/inbox.tsx:POST /continuity/board/search', 'GET /continuity'],
  ['patient/notifications.tsx:GET /notifications/inbox', 'GET /notifications'],
]);

// Use the compiler on source text only. No imports are executed. Shared modules
// over-approximate runtime branches except for the paired support route variants.
export function discover(portal, files) {
  const required = new Set(),
    optional = new Map(),
    unresolved = [],
    seen = new Set();
  const options = {
    noLib: true,
    noResolve: true,
    types: [],
    strict: true,
    jsx: ts.JsxEmit.Preserve,
  };
  const program = ts.createProgram([...files.keys()], options, {
    ...ts.createCompilerHost(options),
    getCurrentDirectory: () => '.',
    getSourceFile: (name) =>
      files.has(name)
        ? ts.createSourceFile(name, files.get(name), ts.ScriptTarget.Latest, true)
        : undefined,
  });
  const checker = program.getTypeChecker();
  const visitFile = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const tree = program.getSourceFile(file);
    assert.ok(tree, 'Missing portal module ' + file);
    const problem = (node) =>
      unresolved.push(
        file + ':' + (tree.getLineAndCharacterOfPosition(node.getStart()).line + 1),
      );
    function dependency(node) {
      if (!node || !ts.isStringLiteralLike(node)) return problem(node ?? tree);
      const path = node.text;
      if (!path.startsWith('.') || path.endsWith('.css') || path.endsWith('.tsv?raw')) return;
      const resolved = ts.resolveModuleName(
        path,
        file,
        {
          moduleResolution: ts.ModuleResolutionKind.Bundler,
          module: ts.ModuleKind.ESNext,
          jsx: ts.JsxEmit.Preserve,
        },
        {
          fileExists: (p) => files.has(posix.normalize(p)),
          readFile: (p) => files.get(posix.normalize(p)),
        },
      ).resolvedModule;
      const child = resolved && posix.normalize(resolved.resolvedFileName);
      if (child) visitFile(child);
      else problem(node);
    }
    function visit(node) {
      if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly)
        dependency(node.moduleSpecifier);
      if (ts.isExportDeclaration(node) && node.moduleSpecifier && !node.isTypeOnly)
        dependency(node.moduleSpecifier);
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
        dependency(node.arguments[0]);
      if (
        ts.isCallExpression(node) &&
        ['fetch', 'window.fetch', 'globalThis.fetch', 'api.request'].includes(
          node.expression.getText(),
        )
      )
        problem(node);
      if (ts.isBindingElement(node) && method.test((node.propertyName ?? node.name).getText()))
        problem(node);
      if (
        ts.isElementAccessExpression(node) &&
        (node.expression.getText() === 'api' ||
          method.test(node.argumentExpression.text) ||
          node.expression.getText().startsWith('createApiClient('))
      )
        problem(node);
      if (ts.isPropertyAccessExpression(node) && method.test(node.name.text)) {
        const call = node.parent;
        if (!ts.isCallExpression(call) || call.expression !== node) return problem(node);
        if (!call.arguments.length) return problem(node);
        const type = checker.getTypeAtLocation(call.arguments[0]);
        const paths = (type.isUnion() ? type.types : [type]).map((t) =>
          t.isStringLiteral() ? t.value : null,
        );
        for (const path of paths) {
          if (!path?.startsWith('/')) {
            problem(node);
            continue;
          }
          if (
            file === 'portal-core/action-centre.tsx' &&
            path === '/support/continuity/board/search' &&
            portal !== 'support'
          )
            continue;
          if (file.startsWith('portal-core/') && paths.length === 2) {
            const normal = path.replace(/^\/support\//, '/');
            if (
              paths.includes(normal) &&
              paths.includes('/support' + normal) &&
              (portal === 'support') !== path.startsWith('/support/')
            )
              continue;
          }
          const op = node.name.text + ' ' + path;
          const fallback = legacy.get(file + ':' + op);
          if (fallback) optional.set(op, fallback);
          else required.add(op);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(tree);
  };
  visitFile(portal + '/main.tsx');
  for (const [op, backup] of optional)
    if (required.has(op) || !required.has(backup)) {
      required.add(op);
      optional.delete(op);
    }
  return {
    required: [...required].sort(),
    fallbacks: Object.fromEntries(optional),
    unresolved,
  };
}

export function current() {
  const files = new Map(
    globSync(root + '**/*.{ts,tsx}').map((path) => [
      path.replaceAll('\\', '/').slice(root.length),
      readFileSync(path, 'utf8'),
    ]),
  );
  const entries = Object.fromEntries(portals.map((p) => [p, discover(p, files)]));
  const manifest = Object.fromEntries(portals.map((p) => [p, entries[p].required]));
  return { manifest, entries };
}

export function report(entry, previous, document) {
  const added = entry.required.filter((op) => !previous.includes(op));
  const missing = entry.required.filter((op) => !supports(document, op));
  const status = entry.unresolved.length
    ? 'unresolved'
    : missing.length
      ? 'hold'
      : added.length
        ? 'verify deployment'
        : 'compatible';
  return { status, added, missing, fallbacks: entry.fallbacks, unresolved: entry.unresolved };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { entries, manifest } = current();
  const candidate = json(schema);
  const write = process.argv[2] === '--write';
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8' });
  const pin = (name) => {
    const { revision } = json(targets[name].file);
    assert.match(revision, /^[\da-f]{40}$/);
    return revision;
  };
  const api = write
    ? candidate
    : JSON.parse(git('cat-file', 'blob', pin('api') + ':' + schema));
  for (const [portal, entry] of Object.entries(entries)) {
    const previous = write
      ? json(requirementsFile)[portal]
      : pinnedRequirements(git, pin(portal), portal);
    console.log(portal, JSON.stringify(report(entry, previous, api)));
    assert.deepEqual(entry.unresolved, [], portal + ' has unresolved API calls or imports');
    checkOperations(portal, [...entry.required, ...Object.keys(entry.fallbacks)], candidate);
  }
  if (write) writeFileSync(requirementsFile, JSON.stringify(manifest, null, 2) + '\n');
  else
    assert.deepEqual(
      json(requirementsFile),
      manifest,
      'Review the changes and run pnpm release:dependencies --write',
    );
}
