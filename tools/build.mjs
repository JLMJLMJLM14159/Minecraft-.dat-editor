// Bundles each source page in src/ into one self-contained file in the
// project root, which works when opened straight from disk (double-click):
//   src/index.html -> index.html  (player editor)
//   src/world.html -> world.html  (world editor)
// The source pages load separate ES modules, which browsers block on file://,
// so they only work through a web server (npm run serve).
// Usage: node tools/build.mjs

import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

const PAGES = [
  {
    html: 'src/index.html', out: 'index.html', entry: 'js/app.js',
    modules: ['js/nbt.js', 'js/snbt.js', 'js/compression.js', 'js/profiles.js', 'js/ui.js', 'js/app.js'],
  },
  {
    html: 'src/world.html', out: 'world.html', entry: 'js/world-app.js',
    modules: ['js/nbt.js', 'js/snbt.js', 'js/compression.js', 'js/ui.js', 'js/world/zip.js', 'js/world/region.js',
      'js/world/chunk.js', 'js/world/world.js', 'js/world-app.js'],
  },
];

function bundle(modules) {
  // All modules share one scope in the bundle, so top-level names must be
  // unique across files (the syntax check below fails loudly if not).
  const js = modules.map((m) => {
    const src = read(m)
      .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
      .replace(/^export\s+(?=(const|let|function|class|async)\b)/gm, '');
    if (/^\s*(import|export)\b/m.test(src)) throw new Error(`${m}: unsupported import/export form`);
    return `// ---- ${m} ----\n${src}`;
  }).join('\n');
  new Function(`"use strict";\n${js}\n`);
  return js;
}

const BANNER = '<!-- Built file: edit src/, js/ and css/ instead, then run "npm run build". -->\n';

for (const page of PAGES) {
  const js = bundle(page.modules);
  let html = read(page.html)
    .replace(/<!-- source-only-start -->[\s\S]*?<!-- source-only-end -->\n/, '')
    .replace('<link rel="stylesheet" href="../css/style.css">', () => `<style>\n${read('css/style.css')}\n</style>`)
    .replace(`<script type="module" src="../${page.entry}"></script>`, () => `<script type="module">\n${js.replace(/<\/script/gi, '<\\/script')}\n</script>`);
  if (html.includes(`../${page.entry}`) || html.includes('../css/') || html.includes('id="source-warning"')) {
    throw new Error(`${page.html}: page was not fully bundled`);
  }
  writeFileSync(join(root, page.out), html.replace('<!doctype html>\n', `<!doctype html>\n${BANNER}`));
  console.log(`Wrote ${page.out} (${(html.length / 1024).toFixed(0)} KB)`);
}
