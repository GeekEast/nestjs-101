import { defineConfig, mergeConfig } from 'vite';
import config from './vite.config.mjs';

// Linux sandboxes present each declared input as a link into the real output tree. The bundler's
// native code follows those links, so module paths leave the project root. Map them back. A file
// that was not declared then fails to load, because it does not exist in the sandbox.
// See https://github.com/aspect-build/rules_js/issues/2888.
function staySandboxed() {
  const layout = /^(.+)\/sandbox\/[^/]+\/\d+(\/execroot\/)/;
  const [sandbox, base, execroot] = layout.exec(process.cwd()) ?? [];
  if (!sandbox) return [];
  const outside = base + execroot;
  return {
    name: 'careflow-stay-sandboxed',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
      if (!resolved?.id.startsWith(outside)) return resolved;
      return { ...resolved, id: sandbox + resolved.id.slice(outside.length) };
    },
  };
}

export default defineConfig((env) => mergeConfig(config(env), { plugins: [staySandboxed()] }));
