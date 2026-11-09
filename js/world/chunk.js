// Reading and writing blocks inside a parsed chunk.
//
// Supported chunk layouts (Java Edition):
//  - 1.18+   : root.sections[].block_states { palette, data }, root.block_entities
//  - 1.13–1.17: root.Level.Sections[] { Palette, BlockStates }, Level.TileEntities
// Pre-1.13 chunks use numeric block ids and can only be viewed in the raw tree.
//
// Block states in a section are 4096 palette indices packed into longs.
// Since 1.16 (DataVersion 2529) an index never spans two longs; before
// that, indices are packed back to back and can span longs.

import { T } from '../nbt.js';

export const AIR = 'minecraft:air';
const AIRS = new Set(['minecraft:air', 'minecraft:cave_air', 'minecraft:void_air']);
export const isAir = (name) => AIRS.has(name);

const DV_FLATTENING = 1451; // 17w47a, 1.13 block states
const DV_NO_SPAN = 2529; // 20w17a, 1.16 packing
const DV_NEW_LAYOUT = 2844; // 21w43a, 1.18 chunk format

const bitsFor = (n) => (n <= 1 ? 0 : 32 - Math.clz32(n - 1));
const tagStr = (v) => ({ type: T.STRING, value: v });

/** Inspect a chunk root and describe its layout. Throws for unsupported chunks. */
export function chunkInfo(root) {
  const dv = root.value.get('DataVersion')?.value ?? 0;
  const level = root.value.get('Level');
  const modern = root.value.has('sections') || (!level && dv >= DV_NEW_LAYOUT);
  const base = modern ? root : level;
  if (!base) throw new Error('Unrecognised chunk format');
  const sectionsKey = modern ? 'sections' : 'Sections';
  const sections = base.value.get(sectionsKey);
  if (!modern && dv < DV_FLATTENING) {
    throw new Error('This chunk was saved before Minecraft 1.13 (numeric block ids). Open it in the world once with a newer version to upgrade it.');
  }
  const minSection = modern ? (root.value.get('yPos')?.value ?? -4) : 0;
  return {
    dv, modern, base, sectionsKey, sections,
    span: dv < DV_NO_SPAN,
    minSection,
    status: String(base.value.get('Status')?.value ?? ''),
    blockEntitiesKey: modern ? 'block_entities' : 'TileEntities',
  };
}

function findSection(info, sy) {
  const list = info.sections?.value ?? [];
  return list.find((s) => Number(s.value.get('Y')?.value) === sy) ?? null;
}

function statesOf(info, section) {
  if (info.modern) {
    const bs = section.value.get('block_states');
    return bs ? { palette: bs.value.get('palette'), data: bs.value.get('data'), holder: bs, dataKey: 'data' } : null;
  }
  const palette = section.value.get('Palette');
  return palette ? { palette, data: section.value.get('BlockStates'), holder: section, dataKey: 'BlockStates' } : null;
}

// ---------- bit packing ----------

export function unpack(longs, bits, count, span) {
  const out = new Uint16Array(count);
  if (!longs || bits === 0) return out;
  const mask = (1n << BigInt(bits)) - 1n;
  if (!span) {
    const per = Math.floor(64 / bits);
    for (let i = 0; i < count; i++) {
      const word = longs[Math.floor(i / per)];
      if (word === undefined) break;
      out[i] = Number((BigInt.asUintN(64, word) >> BigInt((i % per) * bits)) & mask);
    }
  } else {
    for (let i = 0; i < count; i++) {
      const bit = i * bits;
      const w = Math.floor(bit / 64);
      const off = bit % 64;
      let v = BigInt.asUintN(64, longs[w] ?? 0n) >> BigInt(off);
      if (off + bits > 64) v |= BigInt.asUintN(64, longs[w + 1] ?? 0n) << BigInt(64 - off);
      out[i] = Number(v & mask);
    }
  }
  return out;
}

export function pack(values, bits, span) {
  if (bits === 0) return new BigInt64Array(0);
  if (!span) {
    const per = Math.floor(64 / bits);
    const out = new BigInt64Array(Math.ceil(values.length / per));
    for (let i = 0; i < values.length; i++) {
      const w = Math.floor(i / per);
      out[w] = BigInt.asIntN(64, BigInt.asUintN(64, out[w]) | (BigInt(values[i]) << BigInt((i % per) * bits)));
    }
    return out;
  }
  const out = new BigInt64Array(Math.ceil((values.length * bits) / 64));
  for (let i = 0; i < values.length; i++) {
    const bit = i * bits;
    const w = Math.floor(bit / 64);
    const off = bit % 64;
    const v = BigInt(values[i]);
    out[w] = BigInt.asIntN(64, BigInt.asUintN(64, out[w]) | ((v << BigInt(off)) & 0xffffffffffffffffn));
    if (off + bits > 64) out[w + 1] = BigInt.asIntN(64, BigInt.asUintN(64, out[w + 1]) | (v >> BigInt(64 - off)));
  }
  return out;
}

// ---------- block states ----------

/** Turn a palette entry tag into { name, properties }. */
export function stateFromTag(tag) {
  const name = String(tag.value.get('Name')?.value ?? AIR);
  const props = {};
  const p = tag.value.get('Properties');
  if (p) for (const [k, v] of p.value) props[k] = String(v.value);
  return { name, properties: props };
}

function stateToTag(state) {
  const m = new Map([['Name', tagStr(state.name)]]);
  const keys = Object.keys(state.properties ?? {});
  if (keys.length) {
    m.set('Properties', { type: T.COMPOUND, value: new Map(keys.sort().map((k) => [k, tagStr(String(state.properties[k]))])) });
  }
  return { type: T.COMPOUND, value: m };
}

export function sameState(a, b) {
  if (a.name !== b.name) return false;
  const ka = Object.keys(a.properties ?? {}), kb = Object.keys(b.properties ?? {});
  return ka.length === kb.length && ka.every((k) => String(a.properties[k]) === String(b.properties?.[k]));
}

/** "minecraft:oak_stairs[facing=east,half=bottom]" <-> state */
export function formatState(s) {
  const props = Object.entries(s.properties ?? {});
  return props.length ? `${s.name}[${props.map(([k, v]) => `${k}=${v}`).join(',')}]` : s.name;
}

export function parseState(text) {
  const m = /^\s*([a-z0-9_.\-:/]+)\s*(?:\[(.*)\])?\s*$/i.exec(text);
  if (!m) throw new Error('Write a block like minecraft:stone or minecraft:oak_stairs[facing=east]');
  const name = m[1].includes(':') ? m[1].toLowerCase() : `minecraft:${m[1].toLowerCase()}`;
  const properties = {};
  if (m[2]?.trim()) {
    for (const part of m[2].split(',')) {
      const [k, v] = part.split('=').map((s) => s?.trim());
      if (!k || v == null || v === '') throw new Error(`Bad property "${part.trim()}" (use key=value)`);
      properties[k] = v;
    }
  }
  return { name, properties };
}

// Cache of unpacked indices per section tag
const unpacked = new WeakMap();

function sectionIndices(info, section) {
  const st = statesOf(info, section);
  if (!st) return null;
  const cached = unpacked.get(section);
  if (cached && cached.data === st.data && cached.paletteLen === st.palette.value.length) return cached.values;
  const n = st.palette.value.length;
  const bits = n <= 1 && !st.data ? 0 : Math.max(4, bitsFor(n));
  const values = unpack(st.data?.value, bits, 4096, info.span);
  unpacked.set(section, { data: st.data, paletteLen: n, values });
  return values;
}

const idx = (x, y, z) => ((y & 15) << 8) | ((z & 15) << 4) | (x & 15);

/**
 * Block at world coordinates within this chunk.
 * Returns { state, section: 'missing' | 'present' }.
 */
export function getBlock(info, x, y, z) {
  const sy = Math.floor(y / 16);
  const section = findSection(info, sy);
  if (!section) return { state: { name: AIR, properties: {} }, missingSection: true };
  const st = statesOf(info, section);
  if (!st || !st.palette.value.length) return { state: { name: AIR, properties: {} }, missingSection: true };
  const values = sectionIndices(info, section);
  const pi = values[idx(x, y, z)];
  const entry = st.palette.value[pi] ?? st.palette.value[0];
  return { state: stateFromTag(entry), missingSection: false };
}

/** Valid Y range for this chunk, based on its sections. */
export function yRange(info) {
  if (info.modern) {
    const ys = (info.sections?.value ?? []).map((s) => Number(s.value.get('Y').value));
    const lo = Math.min(info.minSection, ...ys.filter((v) => v >= info.minSection));
    const hi = Math.max(lo, ...ys);
    // The lowest/highest stored sections are often light-only; clamp to block sections.
    const blockYs = (info.sections?.value ?? []).filter((s) => s.value.has('block_states')).map((s) => Number(s.value.get('Y').value));
    if (blockYs.length) return { min: Math.min(...blockYs) * 16, max: Math.max(...blockYs) * 16 + 15 };
    return { min: lo * 16, max: hi * 16 + 15 };
  }
  return { min: 0, max: 255 };
}

/**
 * Set the block at world coordinates. Removes any block entity there.
 * Returns { before, removedBlockEntity }.
 */
export function setBlock(info, x, y, z, state) {
  const range = yRange(info);
  if (y < range.min || y > range.max) throw new Error(`Y=${y} is outside this chunk's height (${range.min} to ${range.max})`);
  const sy = Math.floor(y / 16);
  let section = findSection(info, sy);
  if (!section) section = createSection(info, sy);
  let st = statesOf(info, section);
  if (!st) {
    // modern section with only light data
    section.value.set('block_states', { type: T.COMPOUND, value: new Map([['palette', { type: T.LIST, elemType: T.COMPOUND, value: [stateToTag({ name: AIR })] }]]) });
    if (!section.value.has('biomes')) section.value.set('biomes', defaultBiomes(info, sy));
    st = statesOf(info, section);
  }

  const values = new Uint16Array(sectionIndices(info, section));
  const i = idx(x, y, z);
  const palette = st.palette.value;
  const before = stateFromTag(palette[values[i]] ?? palette[0]);

  let pi = palette.findIndex((p) => sameState(stateFromTag(p), state));
  if (pi < 0) { palette.push(stateToTag(state)); pi = palette.length - 1; }
  values[i] = pi;

  // Drop palette entries no longer used, then repack.
  const used = new Uint8Array(palette.length);
  for (const v of values) used[v] = 1;
  const remap = new Int32Array(palette.length);
  const newPalette = [];
  for (let p = 0; p < palette.length; p++) {
    if (used[p]) { remap[p] = newPalette.length; newPalette.push(palette[p]); }
  }
  for (let k = 0; k < values.length; k++) values[k] = remap[values[k]];
  st.palette.value = newPalette;

  if (newPalette.length === 1 && info.modern) {
    st.holder.value.delete(st.dataKey);
  } else {
    const bits = Math.max(4, bitsFor(newPalette.length));
    st.holder.value.set(st.dataKey, { type: T.LONG_ARRAY, value: pack(values, bits, info.span) });
  }
  unpacked.delete(section);

  const removedBlockEntity = removeBlockEntity(info, x, y, z);
  // Ask the game to recalculate lighting for this chunk when it loads.
  if (info.modern || info.base.value.has('isLightOn')) info.base.value.set('isLightOn', { type: T.BYTE, value: 0 });
  return { before, removedBlockEntity };
}

function createSection(info, sy) {
  if (!info.sections) {
    info.sections = { type: T.LIST, elemType: T.COMPOUND, value: [] };
    info.base.value.set(info.sectionsKey, info.sections);
  }
  const m = new Map([['Y', { type: T.BYTE, value: sy }]]);
  if (info.modern) {
    m.set('block_states', { type: T.COMPOUND, value: new Map([['palette', { type: T.LIST, elemType: T.COMPOUND, value: [stateToTag({ name: AIR })] }]]) });
    m.set('biomes', defaultBiomes(info, sy));
  } else {
    m.set('Palette', { type: T.LIST, elemType: T.COMPOUND, value: [stateToTag({ name: AIR })] });
    m.set('BlockStates', { type: T.LONG_ARRAY, value: new BigInt64Array(info.span ? 256 : 256) });
  }
  const section = { type: T.COMPOUND, value: m };
  info.sections.value.push(section);
  info.sections.value.sort((a, b) => Number(a.value.get('Y').value) - Number(b.value.get('Y').value));
  return section;
}

function defaultBiomes(info, sy) {
  // Copy the biome palette of the nearest section so the new one blends in.
  const list = info.sections?.value ?? [];
  let best = null;
  for (const s of list) {
    if (!s.value.has('biomes')) continue;
    if (!best || Math.abs(Number(s.value.get('Y').value) - sy) < Math.abs(Number(best.value.get('Y').value) - sy)) best = s;
  }
  const first = best?.value.get('biomes')?.value.get('palette')?.value[0]?.value ?? 'minecraft:plains';
  return { type: T.COMPOUND, value: new Map([['palette', { type: T.LIST, elemType: T.STRING, value: [tagStr(first)] }]]) };
}

// ---------- block entities ----------

export function findBlockEntity(info, x, y, z) {
  const list = info.base.value.get(info.blockEntitiesKey);
  if (!list) return null;
  return list.value.find((be) =>
    Number(be.value.get('x')?.value) === x && Number(be.value.get('y')?.value) === y && Number(be.value.get('z')?.value) === z) ?? null;
}

function removeBlockEntity(info, x, y, z) {
  const list = info.base.value.get(info.blockEntitiesKey);
  if (!list) return null;
  const i = list.value.findIndex((be) =>
    Number(be.value.get('x')?.value) === x && Number(be.value.get('y')?.value) === y && Number(be.value.get('z')?.value) === z);
  return i >= 0 ? list.value.splice(i, 1)[0] : null;
}

export function restoreBlockEntity(info, be) {
  if (!be) return;
  let list = info.base.value.get(info.blockEntitiesKey);
  if (!list) {
    list = { type: T.LIST, elemType: T.COMPOUND, value: [] };
    info.base.value.set(info.blockEntitiesKey, list);
  }
  list.value.push(be);
}

// ---------- biomes ----------

export function getBiome(info, x, y, z) {
  if (info.modern) {
    const section = findSection(info, Math.floor(y / 16));
    const b = section?.value.get('biomes');
    if (!b) return null;
    const palette = b.value.get('palette')?.value ?? [];
    if (palette.length <= 1) return palette[0]?.value ?? null;
    const bits = bitsFor(palette.length);
    const values = unpack(b.value.get('data')?.value, bits, 64, false);
    const i = (((y & 15) >> 2) << 4) | (((z & 15) >> 2) << 2) | ((x & 15) >> 2);
    return palette[values[i]]?.value ?? null;
  }
  const arr = info.base.value.get('Biomes')?.value;
  if (!arr?.length) return null;
  if (arr.length === 256) return `biome id ${arr[((z & 15) << 4) | (x & 15)]}`;
  const i = ((Math.max(0, Math.min(255, y)) >> 2) << 4) | (((z & 15) >> 2) << 2) | ((x & 15) >> 2);
  return `biome id ${arr[i]}`;
}
