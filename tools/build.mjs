// Bundles the app into one self-contained file: dist/dat-editor.html
// That file works when opened straight from disk (double-click), whereas
// index.html needs a web server because browsers block ES modules on file://.
// Usage: node tools/build.mjs

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => readFileSync(join(root, p), 'utf8');

// Dependency order; all modules share one scope in the bundle, so top-level
// names must be unique across files (the build fails loudly if not).
const modules = ['js/nbt.js', 'js/snbt.js', 'js/compression.js', 'js/profiles.js', 'js/ui.js', 'js/app.js'];

const js = modules.map((m) => {
  const src = read(m)
    .replace(/^import[\s\S]*?from\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^export\s+(?=(const|let|function|class|async)\b)/gm, '');
  if (/^\s*(import|export)\b/m.test(src)) throw new Error(`${m}: unsupported import/export form`);
  return `// ---- ${m} ----\n${src}`;
}).join('\n');

// Syntax/duplicate-name check
new Function(`"use strict";\n${js.replace(/\bawait import\b/g, 'import')}\n`);

const html = read('index.html')
  .replace(/<link rel="stylesheet" href="css\/style.css">/, () => `<style>\n${read('css/style.css')}\n</style>`)
  .replace(/<script type="module" src="js\/app.js"><\/script>/, () => `<script type="module">\n${js.replace(/<\/script/gi, '<\\/script')}\n</script>`);

mkdirSync(join(root, 'dist'), { recursive: true });
writeFileSync(join(root, 'dist', 'dat-editor.html'), html);
console.log(`Wrote dist/dat-editor.html (${(html.length / 1024).toFixed(0)} KB)`);
