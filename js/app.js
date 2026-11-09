import { T, TYPE_NAMES, parseNBT, writeNBT, getPath, defaultTag, cloneTag } from './nbt.js';
import { toSNBT, parseSNBT } from './snbt.js';
import { decompress, compress, Compression } from './compression.js';
import {
  BUILTIN_PROFILES, VANILLA_KEYS, MOD_CONTAINERS, GAME_MODES, DV,
  loadUserProfiles, saveUserProfiles, validateProfile, findClaim, versionForDataVersion,
} from './profiles.js';
import {
  h, fmtValue, uuidFromIntArray, uuidFromLongs, summarize, openModal, editAsSNBT,
  valueEditor, treeEditor, add,
} from './ui.js';

const state = {
  fileName: null,
  compression: Compression.GZIP,
  rootName: '',
  root: null,
  originalBytes: null,
  dirty: false,
  tab: 'overview',
  selectedSlot: null,
  userProfiles: loadUserProfiles(),
};

const $ = (sel) => document.querySelector(sel);
const profiles = () => [...BUILTIN_PROFILES, ...state.userProfiles];

function markDirty() {
  state.dirty = true;
  $('#dirty').hidden = false;
  $('#revert-btn').disabled = false;
}

function markClean() {
  state.dirty = false;
  $('#dirty').hidden = true;
  $('#revert-btn').disabled = true;
}

function notify(msg, kind = 'info') {
  const el = h('div', { class: `toast ${kind}` }, msg);
  $('#toasts').append(el);
  setTimeout(() => el.remove(), kind === 'error' ? 8000 : 3500);
}

// ---------------------------------------------------------------- loading

async function loadFile(file) {
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const { kind, data } = await decompress(bytes);
    const { name, root, trailingBytes } = parseNBT(data);
    Object.assign(state, {
      fileName: file.name, compression: kind, rootName: name, root,
      originalBytes: data, dirty: false, selectedSlot: null,
    });
    markClean();
    $('#save-btn').disabled = false;
    $('#save-btn').title = '';
    $('#file-info').textContent = `${file.name} · ${(bytes.length / 1024).toFixed(1)} KB · ${kind}`;
    $('#welcome').hidden = true;
    $('#editor').hidden = false;
    if (trailingBytes > 0) notify(`Note: ${trailingBytes} extra bytes after the NBT data were ignored.`, 'warn');
    if (!root.value.has('Inventory') && !root.value.has('Pos')) {
      notify('This file loaded, but it doesn\'t look like a player file (no Inventory/Pos). You can still edit it in Raw NBT.', 'warn');
      state.tab = 'raw';
    }
    render();
  } catch (e) {
    console.error(e);
    notify(`Could not read ${file.name}: ${e.message}`, 'error');
  }
}

async function download() {
  if (!state.root) return;
  try {
    const nbt = writeNBT(state.root, state.rootName);
    const out = await compress(nbt, state.compression);
    triggerDownload(new Blob([out], { type: 'application/octet-stream' }), state.fileName || 'player.dat');
    state.dirty = false;
    $('#dirty').hidden = true;
    notify('Saved. Replace the file in world/playerdata while the world is closed (or the player is offline).');
  } catch (e) {
    notify(`Could not save: ${e.message}`, 'error');
  }
}

function triggerDownload(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function revert() {
  if (!state.originalBytes || !confirm('Discard all changes and reload the original file?')) return;
  state.root = parseNBT(state.originalBytes).root;
  state.selectedSlot = null;
  markClean();
  render();
}

// ---------------------------------------------------------------- rendering

const TABS = [
  ['overview', 'Overview'],
  ['inventory', 'Inventory'],
  ['effects', 'Effects & attributes'],
  ['mods', 'Mods & extra data'],
  ['raw', 'Raw NBT'],
];

function render() {
  const nav = $('#tabs');
  nav.textContent = '';
  for (const [id, label] of TABS) {
    let text = label;
    if (id === 'mods') {
      const n = scanModData().length;
      if (n) text += ` (${n})`;
    }
    nav.append(h('button', {
      class: state.tab === id ? 'tab active' : 'tab', role: 'tab',
      onclick: () => { state.tab = id; render(); },
    }, text));
  }
  const panel = $('#panel');
  panel.textContent = '';
  const fn = { overview: renderOverview, inventory: renderInventory, effects: renderEffects, mods: renderMods, raw: renderRaw }[state.tab];
  panel.append(fn());
}

const get = (...path) => getPath(state.root, path);

function renderSection(title, fields, extra) {
  const rows = [];
  const seen = new Set();
  for (const f of fields) {
    const key = f.path.join('/');
    if (seen.has(key)) continue;
    const tag = getPath(state.root, f.path);
    if (!tag) continue;
    seen.add(key);
    rows.push(h('div', { class: 'field' },
      h('label', { title: f.path.join(' › ') }, f.label, h('span', { class: `badge t${tag.type}` }, TYPE_NAMES[tag.type])),
      h('div', { class: 'control' }, valueEditor(tag, f, markDirty), f.hint ? h('div', { class: 'hint' }, f.hint) : null),
    ));
  }
  if (!rows.length && !extra) return null;
  return h('section', { class: 'card' }, h('h2', {}, title), rows, extra);
}

function playerUUID() {
  const u = get('UUID');
  if (u?.type === T.INT_ARRAY) return uuidFromIntArray(u.value);
  const most = get('UUIDMost'), least = get('UUIDLeast');
  if (most && least) return uuidFromLongs(most.value, least.value);
  return state.fileName?.match(/[0-9a-f-]{36}/i)?.[0] ?? 'unknown';
}

function renderOverview() {
  const dv = get('DataVersion')?.value;
  const pos = get('Pos');
  const posText = pos?.value?.length === 3 ? pos.value.map((t) => Math.floor(t.value)).join(', ') : '—';
  const mode = get('playerGameType');
  const health = get('Health');
  const invCount = get('Inventory')?.value?.length ?? 0;
  const mods = scanModData();

  const summary = h('section', { class: 'card summary' },
    h('h2', {}, 'Summary'),
    h('dl', {},
      h('dt', {}, 'Player UUID'), h('dd', { class: 'mono' }, playerUUID()),
      h('dt', {}, 'Saved with'), h('dd', {}, `Minecraft ${versionForDataVersion(dv)}`, dv != null ? h('span', { class: 'hint' }, ` (DataVersion ${dv})`) : null),
      h('dt', {}, 'Game mode'), h('dd', {}, mode ? GAME_MODES[mode.value] ?? mode.value : '—'),
      h('dt', {}, 'Health'), h('dd', {}, health ? `${fmtValue(health)} / 20` : '—'),
      h('dt', {}, 'Dimension'), h('dd', {}, get('Dimension') ? fmtDim(get('Dimension')) : '—'),
      h('dt', {}, 'Position'), h('dd', { class: 'mono' }, posText),
      h('dt', {}, 'XP level'), h('dd', {}, get('XpLevel') ? String(get('XpLevel').value) : '—'),
      h('dt', {}, 'Items'), h('dd', {}, `${invCount} in inventory, ${get('EnderItems')?.value?.length ?? 0} in ender chest`),
      h('dt', {}, 'Recipes known'), h('dd', {}, String(get('recipeBook', 'recipes')?.value?.length ?? '—')),
      h('dt', {}, 'Mod / extra data'), h('dd', {}, mods.length
        ? h('a', { href: '#', onclick: (e) => { e.preventDefault(); state.tab = 'mods'; render(); } }, `${mods.length} entries from ${new Set(mods.map((m) => m.namespace)).size} sources`)
        : 'none found'),
    ));

  const vanilla = BUILTIN_PROFILES[0];
  const sections = vanilla.sections.map((s) => renderSection(s.title, s.fields));
  return h('div', { class: 'grid' }, summary, sections);
}

function fmtDim(tag) {
  if (tag.type === T.STRING) return tag.value;
  return { 0: 'minecraft:overworld', '-1': 'minecraft:the_nether', 1: 'minecraft:the_end' }[tag.value] ?? String(tag.value);
}

// ---------------------------------------------------------------- inventory

function itemFormat() {
  const dv = get('DataVersion')?.value ?? 0;
  const sample = [...(get('Inventory')?.value ?? []), ...(get('EnderItems')?.value ?? [])][0];
  if (sample) return sample.value.has('components') || sample.value.get('count')?.type === T.INT ? 'components' : (sample.value.has('Count') ? 'legacy' : (dv >= DV.ITEM_COMPONENTS ? 'components' : 'legacy'));
  return dv >= DV.ITEM_COMPONENTS ? 'components' : 'legacy';
}

function usesEquipment() {
  const eq = get('equipment');
  if (eq?.type === T.COMPOUND) return true;
  return (get('DataVersion')?.value ?? 0) >= DV.EQUIPMENT_COMPOUND;
}

// A slot reference: { container: 'Inventory'|'EnderItems'|'equipment', slot: number|string }
function findItem(ref) {
  if (ref.container === 'equipment') {
    const eq = get('equipment');
    const tag = eq?.value.get(ref.slot);
    return tag ? { tag, remove: () => eq.value.delete(ref.slot) } : null;
  }
  const list = get(ref.container);
  if (!list) return null;
  const idx = list.value.findIndex((it) => Number(it.value.get('Slot')?.value) === ref.slot);
  if (idx < 0) return null;
  return { tag: list.value[idx], remove: () => list.value.splice(idx, 1) };
}

function newItem(id, count, ref) {
  const fmt = itemFormat();
  const m = new Map();
  if (ref.container !== 'equipment') m.set('Slot', { type: T.BYTE, value: ref.slot });
  m.set('id', { type: T.STRING, value: id.includes(':') ? id : `minecraft:${id}` });
  if (fmt === 'components') m.set('count', { type: T.INT, value: count });
  else m.set('Count', { type: T.BYTE, value: Math.min(count, 127) });
  return { type: T.COMPOUND, value: m };
}

function putItem(ref, item) {
  if (ref.container === 'equipment') {
    if (!get('equipment')) state.root.value.set('equipment', defaultTag(T.COMPOUND));
    get('equipment').value.set(ref.slot, item);
    return;
  }
  if (!get(ref.container)) state.root.value.set(ref.container, { type: T.LIST, elemType: T.COMPOUND, value: [] });
  const list = get(ref.container);
  list.elemType = T.COMPOUND;
  list.value.push(item);
  list.value.sort((a, b) => Number(a.value.get('Slot')?.value ?? 0) - Number(b.value.get('Slot')?.value ?? 0));
}

function itemCount(item) {
  const c = item.value.get('count') ?? item.value.get('Count');
  return c ? Number(c.value) : 1;
}

function itemName(item) {
  // 1.20.5+: components."minecraft:custom_name"; older: tag.display.Name (JSON text)
  const comp = item.value.get('components');
  let name = comp?.value.get('minecraft:custom_name');
  if (!name) name = getPath(item, ['tag', 'display', 'Name']);
  if (!name) return null;
  if (name.type === T.STRING) {
    try {
      const j = JSON.parse(name.value);
      return typeof j === 'string' ? j : j.text ?? name.value;
    } catch { return name.value; }
  }
  if (name.type === T.COMPOUND) return name.value.get('text')?.value ?? null;
  return null;
}

function hueFor(id) {
  let hsh = 0;
  for (const ch of id) hsh = (hsh * 31 + ch.charCodeAt(0)) | 0;
  return Math.abs(hsh) % 360;
}

function slotButton(ref, label) {
  const found = findItem(ref);
  const sel = state.selectedSlot && state.selectedSlot.container === ref.container && state.selectedSlot.slot === ref.slot;
  const cls = ['slot', sel ? 'selected' : '', found ? 'filled' : ''].join(' ');
  let content = [h('span', { class: 'slot-label' }, label ?? '')];
  let title = `${ref.container} slot ${ref.slot} (empty)`;
  if (found) {
    const id = found.tag.value.get('id')?.value ?? '?';
    const short = String(id).split(':').pop();
    const ns = String(id).includes(':') && !String(id).startsWith('minecraft:') ? String(id).split(':')[0] : null;
    const count = itemCount(found.tag);
    const custom = itemName(found.tag);
    const hasExtra = found.tag.value.has('components') || found.tag.value.has('tag');
    title = `${custom ? custom + ' — ' : ''}${id} ×${count}${hasExtra ? ' (has extra data)' : ''}`;
    content = [
      h('span', { class: 'item-name' }, short.replace(/_/g, ' ')),
      ns ? h('span', { class: 'item-ns' }, ns) : null,
      count !== 1 ? h('span', { class: 'item-count' }, String(count)) : null,
      hasExtra ? h('span', { class: 'item-extra', title: 'Has enchantments, names or other data' }, '✦') : null,
    ];
  }
  const btn = h('button', {
    class: cls, title,
    style: found ? `--hue:${hueFor(String(found.tag.value.get('id')?.value ?? ''))}` : null,
    onclick: () => { state.selectedSlot = ref; render(); },
  }, content);
  return btn;
}

function renderInventory() {
  const eq = usesEquipment();
  const inv = (slot) => ({ container: 'Inventory', slot });
  const armour = eq
    ? [['head', 'Head'], ['chest', 'Chest'], ['legs', 'Legs'], ['feet', 'Feet']].map(([s, l]) => slotButton({ container: 'equipment', slot: s }, l))
    : [[103, 'Head'], [102, 'Chest'], [101, 'Legs'], [100, 'Feet']].map(([s, l]) => slotButton(inv(s), l));
  const offhand = eq ? slotButton({ container: 'equipment', slot: 'offhand' }, 'Offhand') : slotButton(inv(-106), 'Offhand');

  const main = []; for (let s = 9; s < 36; s++) main.push(slotButton(inv(s)));
  const hotbar = []; for (let s = 0; s < 9; s++) hotbar.push(slotButton(inv(s), String(s + 1)));
  const ender = []; for (let s = 0; s < 27; s++) ender.push(slotButton({ container: 'EnderItems', slot: s }));

  // Items in slots the standard layout doesn't show (mods sometimes add these)
  const known = new Set([...Array(36).keys(), 100, 101, 102, 103, -106]);
  const odd = (get('Inventory')?.value ?? []).filter((it) => !known.has(Number(it.value.get('Slot')?.value)));
  const extraEquip = eq ? [...(get('equipment')?.value.keys() ?? [])].filter((k) => !['head', 'chest', 'legs', 'feet', 'offhand'].includes(k)) : [];

  const left = h('div', {},
    h('section', { class: 'card' },
      h('h2', {}, 'Inventory'),
      h('div', { class: 'inv-top' },
        h('div', { class: 'armour' }, armour),
        h('div', { class: 'offhand' }, offhand)),
      h('div', { class: 'slots' }, main),
      h('div', { class: 'slots hotbar' }, hotbar),
      odd.length || extraEquip.length ? h('div', {},
        h('h3', {}, 'Other slots'),
        h('p', { class: 'hint' }, 'Items stored in slot numbers outside the normal layout (often added by mods).'),
        h('div', { class: 'slots' },
          odd.map((it) => slotButton(inv(Number(it.value.get('Slot').value)), String(it.value.get('Slot').value))),
          extraEquip.map((k) => slotButton({ container: 'equipment', slot: k }, k)))) : null,
      h('p', { class: 'hint' }, `Item format: ${itemFormat() === 'components' ? '1.20.5+ (count + components)' : 'pre-1.20.5 (Count + tag)'}.`,
        ' Mod items work too – they are just shown by id.')),
    h('section', { class: 'card' },
      h('h2', {}, 'Ender chest'),
      h('div', { class: 'slots' }, ender)),
  );

  return h('div', { class: 'inv-layout' }, left, renderSlotDetail());
}

function renderSlotDetail() {
  const ref = state.selectedSlot;
  const card = h('section', { class: 'card slot-detail' });
  if (!ref) {
    card.append(h('h2', {}, 'Item'), h('p', { class: 'hint' }, 'Click a slot to view or edit the item in it.'));
    return card;
  }
  const found = findItem(ref);
  card.append(h('h2', {}, `${ref.container === 'EnderItems' ? 'Ender chest' : ref.container === 'equipment' ? 'Equipment' : 'Inventory'} · slot ${ref.slot}`));

  if (!found) {
    const idInp = h('input', { type: 'text', class: 'str', placeholder: 'minecraft:diamond_sword', list: 'item-ids' });
    const cntInp = h('input', { type: 'number', class: 'num', value: '1', min: '1', max: '99' });
    add(card,
      h('p', { class: 'hint' }, 'Empty slot. Add an item (modded ids like "create:wrench" work too):'),
      h('div', { class: 'field' }, h('label', {}, 'Item id'), h('div', { class: 'control' }, idInp)),
      h('div', { class: 'field' }, h('label', {}, 'Count'), h('div', { class: 'control' }, cntInp)),
      h('button', {
        class: 'btn primary',
        onclick: () => {
          const id = idInp.value.trim();
          if (!id) { idInp.classList.add('invalid'); return; }
          putItem(ref, newItem(id, Math.max(1, Number(cntInp.value) || 1), ref));
          markDirty(); render();
        },
      }, 'Add item'),
    );
    return card;
  }

  const item = found.tag;
  const idTag = item.value.get('id');
  const cntTag = item.value.get('count') ?? item.value.get('Count');
  const custom = itemName(item);
  add(card,
    custom ? h('p', {}, h('strong', {}, custom)) : null,
    idTag ? h('div', { class: 'field' }, h('label', {}, 'Item id'), h('div', { class: 'control' }, valueEditor(idTag, {}, () => { markDirty(); render(); }))) : null,
    cntTag ? h('div', { class: 'field' }, h('label', {}, 'Count'), h('div', { class: 'control' }, valueEditor(cntTag, { min: 0 }, () => { markDirty(); render(); }))) : null,
    h('h3', {}, 'All item data'),
    h('p', { class: 'hint' }, 'Enchantments, names, durability and any mod data on this item.'),
    treeEditor(item, { name: 'item', onChange: markDirty, open: true, replaceSelf: (t) => { found.remove(); putItem(ref, t); markDirty(); render(); } }),
    h('div', { class: 'btn-row' },
      h('button', {
        class: 'btn',
        onclick: () => editAsSNBT('Edit item as SNBT', item, (t) => {
          if (t.type !== T.COMPOUND) throw new Error('An item must be a compound {…}');
          found.remove(); putItem(ref, t); markDirty(); render();
        }),
      }, 'Edit as SNBT'),
      h('button', {
        class: 'btn danger',
        onclick: () => { found.remove(); markDirty(); render(); },
      }, 'Remove item'),
    ),
  );
  return card;
}

// ---------------------------------------------------------------- effects & attributes

function renderEffects() {
  const newFmt = !!get('active_effects') || (!get('ActiveEffects') && (get('DataVersion')?.value ?? 0) >= 3578);
  const key = newFmt ? 'active_effects' : 'ActiveEffects';
  const list = get(key);
  const effects = list?.value ?? [];

  const effectFields = newFmt
    ? [['id', 'Effect'], ['amplifier', 'Level − 1'], ['duration', 'Duration (ticks, -1 = ∞)'], ['ambient', 'Ambient', true], ['show_particles', 'Particles', true], ['show_icon', 'Icon', true]]
    : [['Id', 'Effect id'], ['Amplifier', 'Level − 1'], ['Duration', 'Duration (ticks, -1 = ∞)'], ['Ambient', 'Ambient', true], ['ShowParticles', 'Particles', true], ['ShowIcon', 'Icon', true]];

  const table = h('table', { class: 'tbl' },
    h('thead', {}, h('tr', {}, effectFields.map(([, l]) => h('th', {}, l)), h('th', {}))),
    h('tbody', {}, effects.map((eff, idx) => h('tr', {},
      effectFields.map(([k, , bool]) => {
        const t = eff.value.get(k);
        return h('td', {}, t ? valueEditor(t, { bool }, markDirty) : '—');
      }),
      h('td', {}, h('button', { class: 'icon-btn danger', title: 'Remove', onclick: () => { list.value.splice(idx, 1); markDirty(); render(); } }, '✕')),
    ))));

  const idInp = h('input', { type: 'text', class: 'str', placeholder: newFmt ? 'minecraft:speed' : 'numeric id, e.g. 1 = speed' });
  const ampInp = h('input', { type: 'number', class: 'num', value: '0', min: '0', max: '255' });
  const durInp = h('input', { type: 'number', class: 'num', value: '-1' });
  const addEffect = () => {
    const id = idInp.value.trim();
    if (!id) { idInp.classList.add('invalid'); return; }
    const m = new Map();
    if (newFmt) {
      m.set('id', { type: T.STRING, value: id.includes(':') ? id : `minecraft:${id}` });
      m.set('amplifier', { type: T.BYTE, value: Number(ampInp.value) | 0 });
      m.set('duration', { type: T.INT, value: Number(durInp.value) | 0 });
      m.set('ambient', { type: T.BYTE, value: 0 });
      m.set('show_particles', { type: T.BYTE, value: 1 });
      m.set('show_icon', { type: T.BYTE, value: 1 });
    } else {
      m.set('Id', { type: T.BYTE, value: Number(id) | 0 });
      m.set('Amplifier', { type: T.BYTE, value: Number(ampInp.value) | 0 });
      m.set('Duration', { type: T.INT, value: Number(durInp.value) | 0 });
      m.set('Ambient', { type: T.BYTE, value: 0 });
      m.set('ShowParticles', { type: T.BYTE, value: 1 });
      m.set('ShowIcon', { type: T.BYTE, value: 1 });
    }
    if (!list) state.root.value.set(key, { type: T.LIST, elemType: T.COMPOUND, value: [] });
    get(key).value.push({ type: T.COMPOUND, value: m });
    markDirty(); render();
  };

  const effectsCard = h('section', { class: 'card wide' },
    h('h2', {}, 'Status effects'),
    effects.length ? table : h('p', { class: 'hint' }, 'No active effects.'),
    h('div', { class: 'add-row' }, h('span', { class: 'hint' }, 'Add effect:'), idInp,
      h('label', { class: 'vec' }, h('span', {}, 'amp'), ampInp), h('label', { class: 'vec' }, h('span', {}, 'ticks'), durInp),
      h('button', { class: 'btn small', onclick: addEffect }, '+ Add')),
  );

  const attrs = get('attributes') ?? get('Attributes');
  const attrNew = !!get('attributes');
  const attrCard = h('section', { class: 'card wide' }, h('h2', {}, 'Attributes'));
  if (!attrs?.value?.length) attrCard.append(h('p', { class: 'hint' }, 'No attributes stored.'));
  else {
    attrCard.append(h('table', { class: 'tbl' },
      h('thead', {}, h('tr', {}, h('th', {}, 'Attribute'), h('th', {}, 'Base value'), h('th', {}, 'Modifiers'))),
      h('tbody', {}, attrs.value.map((a) => {
        const id = a.value.get(attrNew ? 'id' : 'Name');
        const base = a.value.get(attrNew ? 'base' : 'Base');
        const mods = a.value.get(attrNew ? 'modifiers' : 'Modifiers');
        return h('tr', {},
          h('td', { class: 'mono' }, id?.value ?? '?'),
          h('td', {}, base ? valueEditor(base, {}, markDirty) : '—'),
          h('td', {}, mods ? treeEditor(mods, { name: 'modifiers', onChange: markDirty, open: false }) : '—'));
      }))));
    attrCard.append(h('p', { class: 'hint' }, 'Attributes from mods (e.g. "somemod:mana_regen") appear here too.'));
  }

  return h('div', { class: 'grid' }, effectsCard, attrCard);
}

// ---------------------------------------------------------------- mods & extra data

/**
 * Collect everything in the file that isn't plain vanilla:
 *  - top-level keys the vanilla game doesn't write
 *  - each child of known mod-loader containers (ForgeCaps, cardinal_components, ...)
 */
function scanModData() {
  if (!state.root) return [];
  const out = [];
  const nsOf = (k) => (k.includes(':') ? k.split(':')[0] : null);
  for (const [key, tag] of state.root.value) {
    if (key in MOD_CONTAINERS && tag.type === T.COMPOUND) {
      for (const [child, ctag] of tag.value) {
        out.push({ path: [key, child], key: child, tag, child: ctag, container: key, namespace: nsOf(child) ?? key });
      }
      if (tag.value.size === 0) out.push({ path: [key], key, child: tag, container: null, namespace: key });
    } else if (!VANILLA_KEYS.has(key)) {
      out.push({ path: [key], key, child: tag, container: null, namespace: nsOf(key) ?? guessNamespace(key) });
    }
  }
  return out;
}

function guessNamespace(key) {
  if (/^(bukkit|Bukkit|Paper|Spigot|WorldUUID)/.test(key)) return 'bukkit';
  const dot = key.indexOf('.');
  if (dot > 0) return key.slice(0, dot);
  return '(unknown)';
}

function describePath(path) {
  const c = findClaim(profiles(), path);
  if (c) return c.claim.label ?? null;
  if (path.length === 1 && MOD_CONTAINERS[path[0]]) return MOD_CONTAINERS[path[0]];
  return null;
}

function renderMods() {
  const entries = scanModData();
  const wrap = h('div', { class: 'grid' });

  wrap.append(h('section', { class: 'card wide' },
    h('h2', {}, 'Mod, plugin & unrecognised data'),
    h('p', {}, 'Everything here is data the vanilla editor tabs don\'t cover – usually added by mods (Forge/NeoForge/Fabric) or server plugins (Bukkit/Paper). ',
      'It is always preserved when you save, and you can edit any of it in the trees below.'),
    h('p', { class: 'hint' }, 'Tip: mods often check exact tag types. Change values, but avoid changing a tag\'s type unless you know what the mod expects.'),
    entries.length ? null : h('p', {}, h('strong', {}, 'No mod or extra data found in this file.')),
  ));

  // Friendly sections from mod profiles that have field definitions
  for (const p of profiles().slice(1)) {
    for (const s of p.sections ?? []) {
      const sec = renderSection(`${s.title}`, s.fields);
      if (sec) { sec.prepend(h('div', { class: 'profile-tag' }, p.name)); wrap.append(sec); }
    }
  }

  // Group raw entries by namespace
  const groups = new Map();
  for (const e of entries) {
    if (!groups.has(e.namespace)) groups.set(e.namespace, []);
    groups.get(e.namespace).push(e);
  }
  for (const [ns, list] of groups) {
    const first = list[0];
    const claim = findClaim(profiles(), first.path)
      ?? (first.container && ns === first.container ? findClaim(profiles(), [first.container]) : null)
      ?? findClaim(profiles(), [`${ns}:x`]);
    const title = claim?.profile.name ?? (ns === '(unknown)' ? 'Unrecognised' : ns);
    const card = h('section', { class: 'card wide' },
      h('h2', {}, title, claim ? null : h('span', { class: 'pill' }, 'no profile')),
      ns === '(unknown)' ? h('p', { class: 'hint' }, 'Keys with no namespace. These may be from a newer Minecraft version, an older one, or a mod that doesn\'t namespace its data.') : null,
    );
    for (const e of list) {
      const label = describePath(e.path);
      card.append(h('div', { class: 'mod-entry' },
        h('div', { class: 'mod-path mono' }, e.path.join(' › '), label ? h('span', { class: 'desc' }, ` — ${label}`) : null),
        treeEditor(e.child, {
          name: e.key, path: e.path, onChange: markDirty, open: e.child.type !== T.COMPOUND || e.child.value.size <= 8,
          describe: (p) => describePath(p),
          replaceSelf: (t) => {
            const parent = e.container ? get(e.container) : state.root;
            parent.value.set(e.key, t); markDirty(); render();
          },
        }),
      ));
    }
    wrap.append(card);
  }

  wrap.append(renderProfileManager(entries));
  return wrap;
}

function renderProfileManager(entries) {
  const fileInp = h('input', {
    type: 'file', accept: '.json,application/json', hidden: true,
    onchange: async (e) => {
      for (const f of e.target.files) {
        try {
          const p = validateProfile(JSON.parse(await f.text()));
          state.userProfiles = [...state.userProfiles.filter((x) => x.id !== p.id), p];
          saveUserProfiles(state.userProfiles);
          notify(`Loaded profile "${p.name}"`);
        } catch (err) { notify(`${f.name}: ${err.message}`, 'error'); }
      }
      render();
    },
  });

  return h('section', { class: 'card wide' },
    h('h2', {}, 'Mod profiles'),
    h('p', {}, 'A profile is a small JSON file that tells the editor what a mod\'s data means, so it can show friendly labels and inputs instead of raw tags. ',
      'Built-in profiles cover the mod loaders and label some popular mods. You can import your own or generate a starting template from this file.'),
    h('div', { class: 'btn-row' },
      h('button', { class: 'btn', onclick: () => fileInp.click() }, 'Import profile (.json)'),
      h('button', { class: 'btn', onclick: () => generateTemplate(entries), disabled: !entries.length }, 'Generate template from this file'),
      fileInp),
    h('ul', { class: 'profile-list' },
      profiles().map((p) => h('li', {},
        h('strong', {}, p.name), ' ', h('span', { class: 'hint' }, p.builtin ? 'built-in' : 'imported'),
        p.builtin ? null : h('button', {
          class: 'icon-btn danger', title: 'Remove profile',
          onclick: () => {
            state.userProfiles = state.userProfiles.filter((x) => x.id !== p.id);
            saveUserProfiles(state.userProfiles); render();
          },
        }, '✕')))),
  );
}

/** Build a profile skeleton for unknown data: one field per simple value found. */
function generateTemplate(entries) {
  const unclaimed = entries.filter((e) => !findClaim(profiles(), [`${e.namespace}:x`]) && !findClaim(profiles(), e.path));
  if (!unclaimed.length) { notify('Every namespace in this file already has a profile.'); return; }
  const byNs = new Map();
  for (const e of unclaimed) {
    if (!byNs.has(e.namespace)) byNs.set(e.namespace, []);
    byNs.get(e.namespace).push(e);
  }
  const profilesOut = [];
  for (const [ns, list] of byNs) {
    const fields = [];
    const walk = (tag, path, depth) => {
      if (fields.length >= 60 || depth > 5) return;
      if (tag.type === T.COMPOUND) for (const [k, v] of tag.value) walk(v, [...path, k], depth + 1);
      else if (tag.type === T.LIST) { if (tag.value.length && tag.value.length <= 4) tag.value.forEach((v, i) => walk(v, [...path, i], depth + 1)); }
      else if (tag.type !== T.BYTE_ARRAY && tag.type !== T.LONG_ARRAY) {
        const f = { path, label: String(path[path.length - 1]).replace(/[_:]/g, ' ') };
        if (tag.type === T.BYTE && (tag.value === 0 || tag.value === 1)) f.bool = true;
        fields.push(f);
      }
    };
    for (const e of list) walk(e.child, e.path, 0);
    const id = ns.replace(/[^a-z0-9_]/gi, '_').toLowerCase();
    profilesOut.push({
      id, name: ns,
      description: 'Describe what this mod stores here',
      claims: [{ namespace: ns, label: `${ns} data` }, ...list.map((e) => ({ path: e.path, label: e.key }))],
      sections: fields.length ? [{ title: ns, fields }] : [],
    });
  }
  const text = JSON.stringify(profilesOut.length === 1 ? profilesOut[0] : profilesOut, null, 2);
  const ta = h('textarea', { class: 'snbt-input', spellcheck: false });
  ta.value = text;
  openModal('Profile template', [
    h('p', { class: 'hint' }, 'Edit the labels, delete fields you don\'t care about, add "hint", "min"/"max", "options" or "bool", then import it. If several namespaces were found, split the array into one file each.'),
    ta,
  ], [
    { label: 'Close', action: () => {} },
    { label: 'Download', primary: true, action: () => { triggerDownload(new Blob([ta.value], { type: 'application/json' }), 'profile-template.json'); } },
  ]);
}

// ---------------------------------------------------------------- raw

function renderRaw() {
  const results = h('div', { class: 'search-results' });
  const search = h('input', { type: 'search', class: 'str', placeholder: 'Search keys and values… (e.g. diamond, Health, mana)' });
  let timer;
  search.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(() => runSearch(search.value.trim(), results), 200);
  });

  return h('div', {},
    h('section', { class: 'card wide' },
      h('div', { class: 'raw-toolbar' },
        search,
        h('button', {
          class: 'btn',
          onclick: () => editAsSNBT('Edit whole file as SNBT', state.root, (t) => {
            if (t.type !== T.COMPOUND) throw new Error('The root must be a compound {…}');
            state.root = t; markDirty(); render();
          }),
        }, 'Edit whole file as SNBT'),
        h('button', {
          class: 'btn',
          onclick: () => triggerDownload(new Blob([toSNBT(state.root, { indent: 2 })], { type: 'text/plain' }), (state.fileName || 'player') + '.snbt'),
        }, 'Export SNBT'),
      ),
      results,
      treeEditor(state.root, { name: state.rootName || '(root)', onChange: markDirty, open: true, describe: describePath }),
    ));
}

function runSearch(q, out) {
  out.textContent = '';
  if (!q) return;
  const needle = q.toLowerCase();
  const hits = [];
  const walk = (tag, path) => {
    if (hits.length >= 200) return;
    const last = path.length ? String(path[path.length - 1]) : '';
    const leaf = tag.type !== T.COMPOUND && tag.type !== T.LIST;
    const valueMatch = leaf && tag.type === T.STRING && tag.value.toLowerCase().includes(needle);
    if (last.toLowerCase().includes(needle) || valueMatch) hits.push({ tag, path });
    if (tag.type === T.COMPOUND) for (const [k, v] of tag.value) walk(v, [...path, k]);
    else if (tag.type === T.LIST) tag.value.forEach((v, i) => walk(v, [...path, i]));
  };
  walk(state.root, []);
  out.append(h('div', { class: 'hint' }, hits.length >= 200 ? 'First 200 matches:' : `${hits.length} match${hits.length === 1 ? '' : 'es'}`));
  for (const { tag, path } of hits) {
    out.append(h('div', { class: 'hit' },
      h('span', { class: 'mono' }, path.join(' › ')),
      tag.type === T.COMPOUND || tag.type === T.LIST
        ? h('span', { class: 'hint' }, ` ${TYPE_NAMES[tag.type]}: ${summarize(tag)}`)
        : valueEditor(tag, {}, markDirty)));
  }
}

// ---------------------------------------------------------------- startup

function init() {
  const input = $('#file-input');
  input.addEventListener('change', () => { if (input.files[0]) loadFile(input.files[0]); input.value = ''; });
  $('#open-btn').addEventListener('click', () => input.click());
  $('#welcome-open').addEventListener('click', () => input.click());
  $('#save-btn').addEventListener('click', download);
  $('#revert-btn').addEventListener('click', revert);

  const drop = document.body;
  drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('dragging'); });
  drop.addEventListener('dragleave', (e) => { if (e.target === drop || !e.relatedTarget) drop.classList.remove('dragging'); });
  drop.addEventListener('drop', (e) => {
    e.preventDefault(); drop.classList.remove('dragging');
    const f = e.dataTransfer.files[0];
    if (f) loadFile(f);
  });

  window.addEventListener('beforeunload', (e) => { if (state.dirty) { e.preventDefault(); e.returnValue = ''; } });

  if (typeof DecompressionStream === 'undefined') {
    notify('Your browser is too old for this editor (needs the Compression Streams API). Try a current Chrome, Edge, Firefox or Safari.', 'error');
  }

  // Common vanilla item ids for autocomplete; any id (including modded) is accepted.
  const ids = ['diamond_sword', 'netherite_sword', 'diamond_pickaxe', 'netherite_pickaxe', 'elytra', 'totem_of_undying',
    'golden_apple', 'enchanted_golden_apple', 'diamond', 'netherite_ingot', 'iron_ingot', 'emerald', 'ender_pearl',
    'shulker_box', 'diamond_helmet', 'diamond_chestplate', 'diamond_leggings', 'diamond_boots', 'netherite_helmet',
    'netherite_chestplate', 'netherite_leggings', 'netherite_boots', 'bow', 'crossbow', 'trident', 'mace', 'shield',
    'firework_rocket', 'cooked_beef', 'torch', 'oak_log', 'cobblestone', 'experience_bottle', 'name_tag', 'saddle'];
  document.body.append(h('datalist', { id: 'item-ids' }, ids.map((i) => h('option', { value: `minecraft:${i}` }))));
}

// Exposed for debugging in the browser console.
window.datEditor = { state, toSNBT, parseSNBT, cloneTag };

init();
