import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import { defineConfig } from 'eslint/config';
import { readFileSync } from 'node:fs';
import { dirname, relative, resolve, sep, isAbsolute } from 'node:path';
import { dependencies } from './scripts/workspaces.mjs';

const root = import.meta.dirname;
const manifest = (path) => JSON.parse(readFileSync(resolve(root, path), 'utf8'));
const projects = manifest('tsconfig.json').references.map(({ path }) => {
  const dir = resolve(root, path);
  const pkg = manifest(dir + '/package.json');
  return { dir, name: pkg.name, declared: { ...pkg.dependencies, ...pkg.devDependencies } };
});

const boundaries = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    const file = context.physicalFilename;
    const project = projects.find((p) => file.startsWith(p.dir + sep));
    if (!project) throw new Error('No workspace for ' + file);
    function check(node) {
      const spec = node?.value;
      if (typeof spec !== 'string') return;
      let message;
      if (spec.startsWith('.') || isAbsolute(spec)) {
        const target = relative(project.dir, resolve(dirname(file), spec));
        if (target === '..' || target.startsWith('..' + sep) || isAbsolute(target))
          message =
            'Import through the workspace entry point instead of crossing a package directory.';
      } else if (spec.startsWith('@careflow/')) {
        if (
          !dependencies[project.name]?.includes(spec) ||
          project.declared[spec] !== 'workspace:*'
        )
          message =
            project.name +
            ' cannot import ' +
            spec +
            '. Check package direction, exports and workspace dependencies.';
      } else if (project.name === '@careflow/contracts') {
        message = 'Keep the wire contracts free of runtime and framework dependencies.';
      }
      if (message) context.report({ node, message });
    }
    return {
      ImportDeclaration: (node) => check(node.source),
      ExportNamedDeclaration: (node) => check(node.source),
      ExportAllDeclaration: (node) => check(node.source),
      ImportExpression: (node) => check(node.source),
      TSImportType: (node) => check(node.source),
    };
  },
};

// The public directory owns document-level, cross-portal navigation.
const portalNavigation = {
  meta: { type: 'problem', schema: [] },
  create(context) {
    const report = (node) =>
      context.report({
        node,
        message:
          'Use Link or useNavigate inside a portal so the verified workspace stays mounted.',
      });
    const location = (node) => node?.name === 'location' || node?.property?.name === 'location';
    return {
      JSXOpeningElement(node) {
        if (node.name.name !== 'a') return;
        const href = node.attributes.find((attribute) => attribute.name?.name === 'href');
        if (href && !/^(?:#|https?:\/\/|mailto:|tel:)/.test(href.value?.value ?? ''))
          report(node);
      },
      CallExpression({ callee }) {
        if (
          location(callee.object) &&
          ['assign', 'replace', 'reload'].includes(callee.property?.name)
        )
          report(callee);
        if (['pushState', 'replaceState'].includes(callee.property?.name)) report(callee);
      },
      AssignmentExpression({ left }) {
        if (location(left) || (location(left.object) && left.property?.name === 'href'))
          report(left);
      },
    };
  },
};

export default defineConfig(
  { ignores: ['**/dist/**', '**/coverage/**'] },
  {
    files: ['apps/**/*.{ts,tsx}', 'packages/**/*.{ts,tsx}', 'test/**/*.ts'],
    extends: [js.configs.recommended, tseslint.configs.recommended],
    plugins: { careflow: { rules: { boundaries, 'portal-navigation': portalNavigation } } },
    rules: { 'careflow/boundaries': 'error' },
  },
  {
    files: ['apps/web/src/**/*.{ts,tsx}'],
    ignores: ['apps/web/src/patient/directory.tsx'],
    rules: { 'careflow/portal-navigation': 'error' },
  },
  {
    files: ['apps/api/src/appointments/domain.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!@careflow/contracts$)',
              message:
                'Keep appointment rules independent of Nest, persistence and transports.',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['scripts/**/*.mjs', 'eslint.config.mjs'],
    extends: [js.configs.recommended],
    languageOptions: {
      globals: { process: 'readonly', console: 'readonly', Buffer: 'readonly' },
    },
  },
);
