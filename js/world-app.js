import { T, getPath } from './nbt.js';
import { h, add, openModal, treeEditor } from './ui.js';
import { makeZip } from './world/zip.js';
import { compressionName } from './world/region.js';
import { formatState, parseState, isAir, getBlock, yRange } from './world/chunk.js';
import {
  World, DirectoryHandleSource, FileListSource, ZipSource, DIMENSION_LABELS, readDroppedEntry,
} from './world/world.js';

const W = {
  world: null,
  dim: 'minecraft:overworld',
  sel: { x: 0, y: 64, z: 0 },
  lookup: null, // result of world.blockAt for sel
  view: { mode: 'surface', y: 64, cx: 0, cz: 0 }, // map centre (block coords)
  edits: [],
  dirty: false,
  busy: false,
};

const $ = (s) => document.querySelector(s);
const MAP_N = 48; // cells per side

function toast(msg, kind = 'info') {
  const el = h('div', { class: `toast ${kind}` }, msg);
  $('#toasts').append(el);
  setTimeout(() => el.remove(), kind === 'error' ? 9000 : 4000);
}

function setDirty(v) {
  W.dirty = v;
  $('#dirty').hidden = !v;
  $('#download-changes').disabled = !v;
  $('#save-folder').disabled = !v;
}

// ------------------------------------------------------------------ opening

async function openSource(source, label) {
  if (W.dirty && !confirm('Discard unsaved changes to the current world?')) return;
  try {
    $('#file-info').textContent = `Reading ${label}…`;
    const world = await World.open(source);
    W.world = world;
    W.edits = [];
    setDirty(false);
    W.dim = world.dimensions.has('minecraft:overworld') ? 'minecraft:overworld' : world.dimensionIds()[0];
    const d = world.levelData;
    const sx = d?.value.get('SpawnX')?.value ?? 0;
    const sy = d?.value.get('SpawnY')?.value ?? 64;
    const sz = d?.value.get('SpawnZ')?.value ?? 0;
    W.sel = { x: sx, y: sy, z: sz };
    W.view = { mode: 'surface', y: sy, cx: sx, cz: sz };
    const name = d?.value.get('LevelName')?.value ?? label;
    $('#file-info').textContent = `${name} · ${source.kind}`;
    $('#save-folder').hidden = !source.canWrite;
    $('#welcome').hidden = true;
    $('#editor').hidden = false;
    renderAll();
    await lookup();
  } catch (e) {
    console.error(e);
    $('#file-info').textContent = '';
    toast(e.message, 'error');
  }
}

async function pickFolder() {
  if (window.showDirectoryPicker) {
    try {
      const handle = await window.showDirectoryPicker({ id: 'mc-world', mode: 'readwrite' });
      await openSource(new DirectoryHandleSource(handle), handle.name);
    } catch (e) {
      if (e.name !== 'AbortError') toast(e.message, 'error');
    }
  } else {
    $('#folder-input').click();
  }
}

function initOpeners() {
  $('#open-folder').addEventListener('click', pickFolder);
  $('#welcome-folder').addEventListener('click', pickFolder);
  $('#open-zip').addEventListener('click', () => $('#zip-input').click());
  $('#welcome-zip').addEventListener('click', () => $('#zip-input').click());
  $('#folder-input').addEventListener('change', (e) => {
    const files = [...e.target.files];
    if (!files.length) return;
    const entries = files.map((f) => [f.webkitRelativePath || f.name, f]);
    openSource(new FileListSource(entries), files[0].webkitRelativePath.split('/')[0]);
    e.target.value = '';
  });
  $('#zip-input').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (f) openSource(new ZipSource(f), f.name);
    e.target.value = '';
  });

  const body = document.body;
  body.addEventListener('dragover', (e) => { e.preventDefault(); body.classList.add('dragging'); });
  body.addEventListener('dragleave', (e) => { if (!e.relatedTarget) body.classList.remove('dragging'); });
  body.addEventListener('drop', async (e) => {
    e.preventDefault();
    body.classList.remove('dragging');
    const item = [...e.dataTransfer.items].find((i) => i.kind === 'file');
    if (!item) return;
    // Chrome/Edge: a real folder handle, which lets us save in place
    if (item.getAsFileSystemHandle) {
      const handle = await item.getAsFileSystemHandle();
      if (handle?.kind === 'directory') return openSource(new DirectoryHandleSource(handle), handle.name);
    }
    const entry = item.webkitGetAsEntry?.();
    if (entry?.isDirectory) {
      return openSource(new FileListSource(await readDroppedEntry(entry)), entry.name);
    }
    const file = item.getAsFile();
    if (file && /\.zip$/i.test(file.name)) return openSource(new ZipSource(file), file.name);
    toast('Drop a world folder or a .zip of one.', 'warn');
  });

  $('#save-support').textContent = window.showDirectoryPicker
    ? 'Your browser can save straight back into the world folder.'
    : 'Your browser can\'t write to folders, so edits are saved as a .zip of changed files to copy into the world. (Chrome and Edge can save in place.)';
}

// ------------------------------------------------------------------ saving

async function downloadChanges() {
  try {
    const files = await W.world.changedFiles();
    const zip = makeZip(files.map((f) => ({ path: f.rel, data: f.data })));
    const name = (W.world.levelData?.value.get('LevelName')?.value ?? 'world').replace(/[^\w.-]+/g, '_');
    const url = URL.createObjectURL(new Blob([zip], { type: 'application/zip' }));
    const a = h('a', { href: url, download: `${name}-changes.zip` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    openModal('How to apply the changes', h('div', {},
      h('p', {}, `The zip contains ${files.length} changed region file${files.length === 1 ? '' : 's'}:`),
      h('ul', {}, files.map((f) => h('li', { class: 'mono' }, f.rel))),
      h('ol', {},
        h('li', {}, 'Close the world / stop the server.'),
        h('li', {}, 'Back up those files in your world folder.'),
        h('li', {}, 'Extract the zip into the world folder (the one with level.dat), replacing the old files.'))),
    [{ label: 'OK', primary: true, action: () => {} }]);
  } catch (e) {
    toast(`Could not build the changes: ${e.message}`, 'error');
  }
}

async function saveToFolder() {
  const src = W.world.source;
  try {
    if (!(await src.ensureWritable())) { toast('Permission to write to the folder was not granted.', 'error'); return; }
    const files = await W.world.changedFiles();
    for (const f of files) {
      const bak = f.path + '.bak';
      if (!src.files.has(bak)) await src.write(bak, W.world.regionCache.get(f.path).bytes);
      await src.write(f.path, f.data);
    }
    await W.world.commitSaved(files);
    W.edits = [];
    setDirty(false);
    renderEdits();
    toast(`Saved ${files.length} region file${files.length === 1 ? '' : 's'}. Originals kept as .mca.bak.`);
  } catch (e) {
    toast(`Save failed: ${e.message}`, 'error');
  }
}

// ------------------------------------------------------------------ rendering

function renderAll() {
  renderWorldCard();
  renderGoto();
  renderBlockCard();
  renderMap();
  renderEdits();
}

function renderWorldCard() {
  const d = W.world.levelData;
  const v = (k) => d?.value.get(k)?.value;
  const seed = getPath(d, ['WorldGenSettings', 'seed'])?.value ?? v('RandomSeed');
  const modes = { 0: 'Survival', 1: 'Creative', 2: 'Adventure', 3: 'Spectator' };
  const card = $('#world-card');
  card.textContent = '';
  add(card,
    h('h2', {}, v('LevelName') ?? 'World'),
    h('dl', { class: 'kv' },
      h('dt', {}, 'Version'), h('dd', {}, getPath(d, ['Version', 'Name'])?.value ?? (v('DataVersion') ? `DataVersion ${v('DataVersion')}` : 'unknown')),
      h('dt', {}, 'Seed'), h('dd', { class: 'mono' }, seed != null ? String(seed) : '—'),
      h('dt', {}, 'Game mode'), h('dd', {}, modes[v('GameType')] ?? '—'),
      h('dt', {}, 'World spawn'), h('dd', { class: 'mono' }, d ? `${v('SpawnX')} ${v('SpawnY')} ${v('SpawnZ')}` : '—'),
      h('dt', {}, 'Dimensions'), h('dd', {}, W.world.dimensionIds().map((id) => `${dimLabel(id)} (${W.world.dimensions.get(id).regions.size} regions)`).join(', ')),
    ),
    d ? null : h('p', { class: 'hint' }, 'No readable level.dat found – blocks can still be edited.'),
  );
}

function dimLabel(id) { return DIMENSION_LABELS[id] ?? id; }

function renderGoto() {
  const card = $('#goto-card');
  card.textContent = '';
  const dimSel = h('select', {
    onchange: (e) => { W.dim = e.target.value; lookup(); },
  }, W.world.dimensionIds().map((id) => h('option', { value: id, selected: id === W.dim }, dimLabel(id))));

  const inputs = ['x', 'y', 'z'].map((k) => h('input', {
    type: 'text', class: 'num coord', value: String(W.sel[k]), inputmode: 'numeric', 'aria-label': k.toUpperCase(), dataset: { k },
  }));
  // Pasting "x y z" into any box fills all three
  for (const inp of inputs) {
    inp.addEventListener('paste', (e) => {
      const parts = e.clipboardData.getData('text').trim().split(/[\s,]+/);
      if (parts.length === 3 && parts.every((p) => /^~?-?\d+(\.\d+)?$/.test(p))) {
        e.preventDefault();
        parts.forEach((p, i) => { inputs[i].value = String(Math.floor(Number(p.replace('~', '')))); });
      }
    });
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  }
  const go = () => {
    const vals = inputs.map((i) => Number(i.value.trim()));
    if (vals.some((n) => !Number.isFinite(n))) {
      inputs.forEach((i, n) => i.classList.toggle('invalid', !Number.isFinite(vals[n])));
      return;
    }
    const [x, y, z] = vals.map(Math.floor);
    select(x, y, z, true);
  };

  const jumps = [];
  const d = W.world.levelData;
  if (d) jumps.push({ label: 'World spawn', dim: 'minecraft:overworld', pos: ['SpawnX', 'SpawnY', 'SpawnZ'].map((k) => d.value.get(k)?.value ?? 0) });
  for (const p of W.world.players) {
    const pos = p.root.value.get('Pos')?.value;
    if (!pos || pos.length !== 3) continue;
    let dim = p.root.value.get('Dimension')?.value ?? 'minecraft:overworld';
    if (typeof dim === 'number') dim = { 0: 'minecraft:overworld', '-1': 'minecraft:the_nether', 1: 'minecraft:the_end' }[dim];
    jumps.push({ label: p.name.length > 20 ? p.name.slice(0, 8) + '…' : p.name, title: p.name, dim, pos: pos.map((t) => Math.floor(t.value)) });
  }

  add(card,
    h('h2', {}, 'Go to coordinates'),
    h('div', { class: 'field' }, h('label', {}, 'Dimension'), h('div', { class: 'control' }, dimSel)),
    h('div', { class: 'coords' },
      inputs.map((inp, i) => h('label', { class: 'vec' }, h('span', {}, 'XYZ'[i]), inp)),
      h('button', { class: 'btn primary', onclick: go }, 'Look up')),
    h('p', { class: 'hint' }, 'Use the "Block" (or "XYZ") numbers from the F3 screen. You can paste "x y z" into any box.'),
    jumps.length ? h('div', { class: 'jumps' }, h('span', { class: 'hint' }, 'Jump to:'),
      jumps.map((j) => h('button', {
        class: 'btn small', title: j.title ?? `${dimLabel(j.dim)} ${j.pos.join(' ')}`,
        onclick: () => {
          if (W.world.dimensions.has(j.dim)) W.dim = j.dim;
          renderGoto();
          select(...j.pos, true);
        },
      }, j.label))) : null,
  );
}

async function select(x, y, z, recenter = false) {
  W.sel = { x, y, z };
  if (recenter) W.view = { ...W.view, cx: x, cz: z, y };
  for (const inp of document.querySelectorAll('.coord')) inp.value = String(W.sel[inp.dataset.k]);
  await lookup();
}

async function lookup() {
  const { x, y, z } = W.sel;
  try {
    W.lookup = await W.world.blockAt(W.dim, x, y, z);
    W.lookupError = null;
  } catch (e) {
    W.lookup = null;
    W.lookupError = e.message;
  }
  renderBlockCard();
  renderMap();
}

function renderBlockCard() {
  const card = $('#block-card');
  card.textContent = '';
  const { x, y, z } = W.sel;
  const cx = Math.floor(x / 16), cz = Math.floor(z / 16);
  add(card, h('h2', {}, `Block at ${x} ${y} ${z}`),
    h('div', { class: 'hint' }, `${dimLabel(W.dim)} · chunk ${cx}, ${cz} · region r.${Math.floor(cx / 32)}.${Math.floor(cz / 32)}.mca`));

  if (W.lookupError) { add(card, h('p', { class: 'error-text' }, W.lookupError)); return; }
  const r = W.lookup;
  if (!r) return;
  if (!r.generated) {
    add(card, h('p', {}, 'This chunk hasn\'t been generated yet – nobody has been here. There is no block to show or change.'));
    return;
  }
  const outOfRange = y < r.range.min || y > r.range.max;
  if (outOfRange) add(card, h('p', { class: 'warn-box' }, `Y=${y} is outside the world's build height here (${r.range.min} to ${r.range.max}).`));
  if (!/full$/.test(r.chunk.info.status)) {
    add(card, h('p', { class: 'warn-box' }, `This chunk is only partly generated (status "${r.chunk.info.status.replace('minecraft:', '')}"). The game will finish generating it later, which may overwrite edits.`));
  }

  const st = r.state;
  const props = Object.entries(st.properties);
  add(card,
    h('div', { class: 'block-name' },
      h('span', { class: 'swatch', style: `background:${blockColor(st.name)}` }),
      h('strong', { class: 'mono' }, st.name)),
    props.length ? h('table', { class: 'tbl props' }, h('tbody', {}, props.map(([k, v]) => h('tr', {}, h('th', {}, k), h('td', { class: 'mono' }, v))))) : null,
    h('dl', { class: 'kv' },
      r.biome ? [h('dt', {}, 'Biome'), h('dd', { class: 'mono' }, r.biome)] : null,
      h('dt', {}, 'Chunk data'), h('dd', {}, `${compressionName(r.chunk.compression)}, DataVersion ${r.chunk.info.dv}`,
        ' · ', h('a', { href: '#', onclick: (e) => { e.preventDefault(); showChunkNBT(r.chunk); } }, 'view raw chunk NBT')),
    ),
  );

  if (r.blockEntity) {
    add(card,
      h('h3', {}, 'Block entity data'),
      h('p', { class: 'hint' }, 'Contents, custom names, sign text, spawner settings… Edit them here.'),
      treeEditor(r.blockEntity, {
        name: String(r.blockEntity.value.get('id')?.value ?? 'block entity'),
        open: true,
        onChange: () => { W.world.markChunkDirty(r.chunk); setDirty(true); },
      }));
  }

  if (outOfRange) return;
  const input = h('input', { type: 'text', class: 'str wide-input', value: formatState(st), list: 'block-ids', spellcheck: false, 'aria-label': 'New block' });
  const err = h('div', { class: 'error-text' });
  const apply = async () => {
    try {
      const state = parseState(input.value);
      await setBlockTo(state);
    } catch (e) { err.textContent = e.message; input.classList.add('invalid'); }
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') apply(); });
  input.addEventListener('input', () => { err.textContent = ''; input.classList.remove('invalid'); });

  add(card,
    h('h3', {}, 'Change block'),
    h('div', { class: 'set-row' }, input, h('button', { class: 'btn primary', onclick: apply }, 'Set block')),
    err,
    h('div', { class: 'jumps' }, h('span', { class: 'hint' }, 'Quick:'),
      ['minecraft:air', 'minecraft:stone', 'minecraft:glass', 'minecraft:diamond_block', 'minecraft:water[level=0]'].map((s) =>
        h('button', { class: 'btn small', onclick: () => { input.value = s; apply(); } }, s.replace('minecraft:', '')))),
    h('p', { class: 'hint' }, 'Same format as /setblock: ', h('code', {}, 'minecraft:oak_stairs[facing=east,half=bottom]'),
      '. Modded blocks work too (e.g. ', h('code', {}, 'create:andesite_casing'), '). Blocks aren\'t checked against a list, so check the spelling.'),
    r.blockEntity ? h('p', { class: 'warn-box' }, 'Changing this block deletes its block entity data shown above (e.g. a chest\'s items). Undo brings it back.') : null,
  );
}

async function setBlockTo(state) {
  const { x, y, z } = W.sel;
  const before = W.lookup?.state;
  if (before && before.name === state.name && JSON.stringify(before.properties) === JSON.stringify(state.properties)) return;
  const res = await W.world.setBlockAt(W.dim, x, y, z, state);
  W.edits.push({ dim: W.dim, x, y, z, before: res.before, after: state, removedBlockEntity: res.removedBlockEntity });
  setDirty(true);
  await lookup();
  renderEdits();
}

function showChunkNBT(chunk) {
  openModal(`Chunk ${chunk.cx}, ${chunk.cz} (raw NBT)`, [
    h('p', { class: 'hint' }, 'Everything stored for this chunk. Edits here are saved with the world – be careful.'),
    treeEditor(chunk.root, {
      name: 'chunk', open: true,
      onChange: () => { W.world.markChunkDirty(chunk); setDirty(true); },
    }),
  ], [{ label: 'Close', primary: true, action: () => { lookup(); } }]);
}

function renderEdits() {
  const card = $('#edits-card');
  card.textContent = '';
  add(card, h('h2', {}, `Changes${W.edits.length ? ` (${W.edits.length})` : ''}`));
  if (!W.edits.length) {
    add(card, h('p', { class: 'hint' }, W.dirty ? 'Block entity / raw NBT edits are pending.' : 'No changes yet.'));
    return;
  }
  add(card,
    h('ol', { class: 'edit-list' }, W.edits.slice().reverse().map((e) => h('li', {},
      h('a', {
        href: '#', class: 'mono',
        onclick: (ev) => { ev.preventDefault(); W.dim = e.dim; renderGoto(); select(e.x, e.y, e.z, true); },
      }, `${e.x} ${e.y} ${e.z}`),
      e.dim !== 'minecraft:overworld' ? h('span', { class: 'hint' }, ` (${dimLabel(e.dim)})`) : null,
      ': ', h('span', { class: 'mono' }, short(formatState(e.before))), ' → ', h('span', { class: 'mono' }, short(formatState(e.after))))),
    ),
    h('div', { class: 'btn-row' },
      h('button', {
        class: 'btn',
        onclick: async () => {
          const e = W.edits.pop();
          await W.world.undoEdit(e);
          if (!W.edits.length && !W.world.dirtyRegions.size) setDirty(false);
          await lookup();
          renderEdits();
        },
      }, 'Undo last change')),
  );
}

const short = (s) => s.replace(/^minecraft:/, '');

// ------------------------------------------------------------------ map

const COLORS = {
  air: null, cave_air: null, void_air: null,
  stone: '#7d7d7d', deepslate: '#4d4d52', cobblestone: '#6f6f6f', bedrock: '#333', granite: '#9a6b58', diorite: '#bcbcbc', andesite: '#8a8a8a', tuff: '#6c6d63',
  dirt: '#8b5e3c', grass_block: '#5d9b3a', short_grass: '#6fae45', tall_grass: '#6fae45', podzol: '#6a4a24', mycelium: '#7b6b80',
  sand: '#dbcf9a', red_sand: '#bf6d2f', sandstone: '#d8cb8e', gravel: '#857f7a', clay: '#a0a6b3',
  water: '#3f76e4', lava: '#e8691b', ice: '#9ac0f8', packed_ice: '#8fb4ef', snow: '#f4fbfb', snow_block: '#f4fbfb', powder_snow: '#f4fbfb',
  oak_log: '#6b5332', oak_leaves: '#3f7a1f', birch_leaves: '#5f8f3a', spruce_leaves: '#3b5e3b', jungle_leaves: '#3a8a1f', acacia_leaves: '#5a8a2a', dark_oak_leaves: '#2f6a1a', azalea_leaves: '#5e8a35', mangrove_leaves: '#4f8a2a', cherry_leaves: '#e9b4cf',
  oak_planks: '#a8854f', netherrack: '#6e2f2f', soul_sand: '#4f3c2f', nether_quartz_ore: '#8c5a55', glowstone: '#e0b45a', basalt: '#4d4d55', blackstone: '#2c262c', crimson_nylium: '#8a1f1f', warped_nylium: '#2b7265',
  end_stone: '#e0e2a8', obsidian: '#1b1428', diamond_ore: '#7aa4a3', iron_ore: '#9c8b80', coal_ore: '#5b5b5b', gold_ore: '#b8a35a', chest: '#a0732f', glass: '#c9e6ef', diamond_block: '#62e5d8',
};

function blockColor(name) {
  const key = name.replace(/^minecraft:/, '');
  if (key in COLORS) return COLORS[key] ?? 'transparent';
  if (/leaves$/.test(key)) return '#3f7a1f';
  if (/_log$|_wood$|_stem$/.test(key)) return '#6b5332';
  if (/planks$/.test(key)) return '#a8854f';
  if (/ore$/.test(key)) return '#8f8f8f';
  if (/wool$|concrete$|terracotta$/.test(key)) return '#b08d8d';
  let hsh = 0;
  for (const ch of name) hsh = (hsh * 31 + ch.charCodeAt(0)) | 0;
  return `hsl(${Math.abs(hsh) % 360} 40% 55%)`;
}

let mapToken = 0;
async function renderMap() {
  const card = $('#map-card');
  const token = ++mapToken;
  const v = W.view;
  const x0 = v.cx - MAP_N / 2, z0 = v.cz - MAP_N / 2;

  if (!card.dataset.built) buildMapShell(card);
  card.querySelector('.map-title').textContent = v.mode === 'surface' ? 'Top-down view' : `Slice at Y = ${v.y}`;
  card.querySelector('.ylevel').hidden = v.mode !== 'slice';
  card.querySelector('.ylevel-value').textContent = String(v.y);
  for (const b of card.querySelectorAll('[data-mode]')) b.classList.toggle('active', b.dataset.mode === v.mode);

  // Gather the cells
  const cells = new Array(MAP_N * MAP_N);
  const chunks = new Map();
  for (let ccx = Math.floor(x0 / 16); ccx <= Math.floor((x0 + MAP_N - 1) / 16); ccx++) {
    for (let ccz = Math.floor(z0 / 16); ccz <= Math.floor((z0 + MAP_N - 1) / 16); ccz++) {
      try { chunks.set(`${ccx},${ccz}`, await W.world.chunk(W.dim, ccx, ccz)); } catch { chunks.set(`${ccx},${ccz}`, 'error'); }
      if (token !== mapToken) return;
    }
  }
  for (let j = 0; j < MAP_N; j++) {
    for (let i = 0; i < MAP_N; i++) {
      const x = x0 + i, z = z0 + j;
      const c = chunks.get(`${Math.floor(x / 16)},${Math.floor(z / 16)}`);
      if (!c || c === 'error') { cells[j * MAP_N + i] = { missing: true, error: c === 'error' }; continue; }
      if (v.mode === 'slice') {
        cells[j * MAP_N + i] = { name: getBlock(c.info, x, v.y, z).state.name, y: v.y };
      } else {
        // First solid block below open air. In dimensions with a roof (the
        // Nether) this skips the ceiling and shows the floor underneath.
        const r = yRange(c.info);
        let found = null;
        let seenAir = false;
        for (let y = r.max; y >= r.min; y--) {
          const n = getBlock(c.info, x, y, z).state.name;
          if (isAir(n)) seenAir = true;
          else if (seenAir) { found = { name: n, y }; break; }
        }
        cells[j * MAP_N + i] = found ?? { name: 'minecraft:air', y: r.min };
      }
    }
  }
  W.mapCells = { cells, x0, z0 };
  drawMap(card.querySelector('canvas'));
}

function buildMapShell(card) {
  card.dataset.built = '1';
  const canvas = h('canvas', { class: 'map', width: 480, height: 480, 'aria-label': 'Map of blocks around the selected position' });
  const hover = h('div', { class: 'map-hover mono' }, ' ');
  const pan = (dx, dz) => { W.view.cx += dx; W.view.cz += dz; renderMap(); };
  const setY = (dy) => { W.view.y += dy; renderMap(); };

  canvas.addEventListener('mousemove', (e) => {
    const cell = cellAt(canvas, e);
    if (!cell) return;
    const c = cell.data;
    hover.textContent = c.missing ? `${cell.x}, ${cell.z}: not generated` : `${cell.x} ${c.y} ${cell.z}: ${short(c.name)}`;
  });
  canvas.addEventListener('mouseleave', () => { hover.textContent = ' '; });
  canvas.addEventListener('click', (e) => {
    const cell = cellAt(canvas, e);
    if (!cell || cell.data.missing) return;
    select(cell.x, cell.data.y, cell.z);
  });

  add(card,
    h('div', { class: 'map-head' },
      h('h2', { class: 'map-title' }, 'Map'),
      h('div', { class: 'seg' },
        h('button', { class: 'seg-btn', dataset: { mode: 'surface' }, onclick: () => { W.view.mode = 'surface'; renderMap(); } }, 'Top-down'),
        h('button', { class: 'seg-btn', dataset: { mode: 'slice' }, onclick: () => { W.view.mode = 'slice'; W.view.y = W.sel.y; renderMap(); } }, 'Slice at Y')),
      h('span', { class: 'ylevel inline' },
        h('button', { class: 'btn small', onclick: () => setY(-1), title: 'Down one' }, 'Y −'),
        h('span', { class: 'ylevel-value mono' }, ''),
        h('button', { class: 'btn small', onclick: () => setY(1), title: 'Up one' }, 'Y +'))),
    h('div', { class: 'map-wrap' },
      h('button', { class: 'pan pan-n', onclick: () => pan(0, -16), title: 'North' }, '▲'),
      h('button', { class: 'pan pan-w', onclick: () => pan(-16, 0), title: 'West' }, '◀'),
      canvas,
      h('button', { class: 'pan pan-e', onclick: () => pan(16, 0), title: 'East' }, '▶'),
      h('button', { class: 'pan pan-s', onclick: () => pan(0, 16), title: 'South' }, '▼')),
    hover,
    h('p', { class: 'hint' }, `${MAP_N}×${MAP_N} blocks around the selected position. North is up. Click a block to select it. Thin lines are chunk borders, hatched areas aren't generated.`),
  );
}

function cellAt(canvas, e) {
  if (!W.mapCells) return null;
  const rect = canvas.getBoundingClientRect();
  const i = Math.floor(((e.clientX - rect.left) / rect.width) * MAP_N);
  const j = Math.floor(((e.clientY - rect.top) / rect.height) * MAP_N);
  if (i < 0 || j < 0 || i >= MAP_N || j >= MAP_N) return null;
  return { x: W.mapCells.x0 + i, z: W.mapCells.z0 + j, data: W.mapCells.cells[j * MAP_N + i] };
}

function drawMap(canvas) {
  const { cells, x0, z0 } = W.mapCells;
  const ctx = canvas.getContext('2d');
  const s = canvas.width / MAP_N;
  const dark = matchMedia('(prefers-color-scheme: dark)').matches;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = dark ? '#1b1f24' : '#eef0f3';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (let j = 0; j < MAP_N; j++) {
    for (let i = 0; i < MAP_N; i++) {
      const c = cells[j * MAP_N + i];
      if (c.missing) {
        ctx.strokeStyle = dark ? '#333a42' : '#cfd4da';
        ctx.beginPath(); ctx.moveTo(i * s, (j + 1) * s); ctx.lineTo((i + 1) * s, j * s); ctx.stroke();
        continue;
      }
      const col = blockColor(c.name);
      if (col === 'transparent') continue;
      ctx.fillStyle = col;
      ctx.fillRect(i * s, j * s, Math.ceil(s), Math.ceil(s));
      if (W.view.mode === 'surface') {
        // shade by height difference with the cell to the north
        const n = j > 0 ? cells[(j - 1) * MAP_N + i] : null;
        if (n && !n.missing) {
          const d = c.y - n.y;
          if (d !== 0) {
            ctx.fillStyle = d > 0 ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.22)';
            ctx.fillRect(i * s, j * s, Math.ceil(s), Math.ceil(s));
          }
        }
      }
    }
  }
  // chunk borders
  ctx.strokeStyle = dark ? 'rgba(255,255,255,0.18)' : 'rgba(0,0,0,0.15)';
  ctx.lineWidth = 1;
  for (let i = 0; i <= MAP_N; i++) {
    if (((x0 + i) & 15) === 0) { ctx.beginPath(); ctx.moveTo(i * s + 0.5, 0); ctx.lineTo(i * s + 0.5, canvas.height); ctx.stroke(); }
    if (((z0 + i) & 15) === 0) { ctx.beginPath(); ctx.moveTo(0, i * s + 0.5); ctx.lineTo(canvas.width, i * s + 0.5); ctx.stroke(); }
  }
  // selection
  const si = W.sel.x - x0, sj = W.sel.z - z0;
  if (si >= 0 && sj >= 0 && si < MAP_N && sj < MAP_N) {
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#ff2d55';
    ctx.strokeRect(si * s + 1, sj * s + 1, s - 2, s - 2);
  }
}

// ------------------------------------------------------------------ init

function init() {
  initOpeners();
  $('#download-changes').addEventListener('click', downloadChanges);
  $('#save-folder').addEventListener('click', saveToFolder);
  window.addEventListener('beforeunload', (e) => { if (W.dirty) { e.preventDefault(); e.returnValue = ''; } });
  const blocks = ['air', 'stone', 'cobblestone', 'dirt', 'grass_block', 'sand', 'gravel', 'glass', 'oak_planks', 'oak_log[axis=y]',
    'water[level=0]', 'lava[level=0]', 'bedrock', 'obsidian', 'diamond_block', 'gold_block', 'iron_block', 'torch', 'chest[facing=north]',
    'crafting_table', 'furnace[facing=north,lit=false]', 'glowstone', 'sea_lantern', 'tnt', 'deepslate', 'netherrack', 'end_stone',
    'oak_stairs[facing=east,half=bottom,shape=straight,waterlogged=false]', 'oak_slab[type=bottom,waterlogged=false]', 'white_wool', 'spawner'];
  document.body.append(h('datalist', { id: 'block-ids' }, blocks.map((b) => h('option', { value: `minecraft:${b}` }))));
  if (typeof DecompressionStream === 'undefined') toast('Your browser is too old for this editor. Try a current Chrome, Edge, Firefox or Safari.', 'error');
  // Re-draw on theme change
  matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change', () => W.mapCells && drawMap($('#map-card canvas')));
}

// Exposed for debugging in the browser console.
window.worldEditor = { state: W, openSource, DirectoryHandleSource };
init();
