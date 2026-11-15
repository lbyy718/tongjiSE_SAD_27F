import { build } from 'esbuild';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const inlineCss = {
  name: 'plugin-inline-css',
  setup(builder) {
    builder.onResolve({ filter: /\.css\?inline$/ }, (args) => ({
      path: path.resolve(args.resolveDir, args.path.replace(/\?inline$/, '')),
      namespace: 'inline-css',
    }));
    builder.onResolve({ filter: /\?raw$/ }, (args) => ({ path: path.resolve(root, 'node_modules', args.path.replace(/\?raw$/, '')), namespace: 'inline-css' }));
    builder.onLoad({ filter: /.*/, namespace: 'inline-css' }, async (args) => ({
      contents: await readFile(args.path, 'utf8'), loader: 'text',
    }));
  },
};

await build({
  absWorkingDir: root, entryPoints: ['src/index.ts'], outfile: 'lib/index.js',
  platform: 'node', format: 'esm', target: 'node22', bundle: true,
  external: ['@deepseek-ai/cordis', '@deepseek-ai/dsh-tools', '@deepseek-ai/dsh-typert-protocol', '@deepseek-ai/dsh-typert-protocol/remote-info'],
});

// DSH consumes a lazy factory, not an ordinary Vite index.html or ESM entry.
// PNG assets are inlined; React stays supplied by the host.
const result = await build({
  absWorkingDir: root, entryPoints: ['src/client/index.tsx'], outfile: 'lib/client.js',
  bundle: true, format: 'cjs', platform: 'browser', target: 'es2022',
  jsx: 'automatic', external: ['react', 'react/jsx-runtime', '@deepseek-ai/dsh-client-ui-primitives'], plugins: [inlineCss],
  loader: { '.png': 'dataurl' },
  metafile: true,
  banner: { js: `window.__ModuleLoader__.load({ id: ${JSON.stringify(pkg.name)}, factory: (require) => {\nconst module = { exports: {} }; const exports = module.exports;` },
  footer: { js: 'return module.exports;\n} });' },
});
const externals = new Set(Object.values(result.metafile.outputs).flatMap((output) =>
  output.imports.filter((item) => item.external).map((item) => item.path)));
for (const name of externals) {
  if (!['react', 'react/jsx-runtime', '@deepseek-ai/dsh-client-ui-primitives'].includes(name)) {
    throw new Error(`Undeclared plugin external: ${name}`);
  }
}
console.log('DSH plugin built: lib/index.js + lib/client.js (host-shared React)');
