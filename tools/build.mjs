// Bundles each page into one self-contained file in dist/:
//   dist/dat-editor.html    (player editor, from index.html)
//   dist/world-editor.html  (world editor, from world.html)
// Those files work when opened straight from disk (double-click), whereas the
// source pages need a web server because browsers block ES modules on file://.
// Usage: node tools/build.mjs

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

const PAGES = [
  {
    html: 'index.html', out: 'dat-editor.html', entry: 'js/app.js',
    modules: ['js/nbt.js', 'js/snbt.js', 'js/compression.js', 'js/profiles.js', 'js/ui.js', 'js/app.js'],
  },
  {
    html: 'world.html', out: 'world-editor.html', entry: 'js/world-app.js',
    modules: ['js/nbt.js', 'js/snbt.js', 'js/compression.js', 'js/ui.js', 'js/world/zip.js', 'js/world/region.js',
      'js/world/chunk.js', 'js/world/world.js', 'js/world-app.js'],
  },
];
const LINKS = Object.fromEntries(PAGES.map((p) => [p.html, p.out]));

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

mkdirSync(join(root, 'dist'), { recursive: true });
for (const page of PAGES) {
  const js = bundle(page.modules);
  let html = read(page.html)
    .replace(/<link rel="stylesheet" href="css\/style.css">/, () => `<style>\n${read('css/style.css')}\n</style>`)
    .replace(new RegExp(`<script type="module" src="${page.entry}"></script>`), () => `<script type="module">\n${js.replace(/<\/script/gi, '<\\/script')}\n</script>`);
  for (const [from, to] of Object.entries(LINKS)) html = html.replaceAll(`href="${from}"`, `href="${to}"`);
  if (html.includes(`src="${page.entry}"`)) throw new Error(`${page.html}: script tag not replaced`);
  writeFileSync(join(root, 'dist', page.out), html);
  console.log(`Wrote dist/${page.out} (${(html.length / 1024).toFixed(0)} KB)`);
}
