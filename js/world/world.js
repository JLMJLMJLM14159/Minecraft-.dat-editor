// A Minecraft world opened from a folder or zip, with lazy region loading.

import { parseNBT } from '../nbt.js';
import { decompress } from '../compression.js';
import { ZipReader } from './zip.js';
import { RegionFile } from './region.js';
import { chunkInfo, getBlock, setBlock, findBlockEntity, restoreBlockEntity, getBiome, yRange } from './chunk.js';

// ---------- sources: where the world's files come from ----------

/** Folder opened with the File System Access API (Chrome/Edge). Can save in place. */
export class DirectoryHandleSource {
  constructor(handle) { this.handle = handle; this.kind = 'folder'; this.canWrite = true; this.files = new Map(); }
  async scan() {
    const walk = async (dir, prefix, depth) => {
      for await (const [name, h] of dir.entries()) {
        const path = prefix + name;
        if (h.kind === 'directory') {
          if (depth < 8) await walk(h, path + '/', depth + 1);
        } else {
          this.files.set(path, h);
        }
      }
    };
    await walk(this.handle, '', 0);
  }
  async read(path) {
    const h = this.files.get(path);
    if (!h) return null;
    return new Uint8Array(await (await h.getFile()).arrayBuffer());
  }
  async ensureWritable() {
    const opts = { mode: 'readwrite' };
    if ((await this.handle.queryPermission?.(opts)) === 'granted') return true;
    return (await this.handle.requestPermission?.(opts)) === 'granted';
  }
  async write(path, bytes) {
    const parts = path.split('/');
    let dir = this.handle;
    for (const p of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(p, { create: true });
    const fh = await dir.getFileHandle(parts[parts.length - 1], { create: true });
    const w = await fh.createWritable();
    await w.write(bytes);
    await w.close();
    this.files.set(path, fh);
  }
}

/** Files from <input webkitdirectory> or a dropped folder. Read-only. */
export class FileListSource {
  constructor(entries) { this.kind = 'folder (read-only)'; this.canWrite = false; this.files = new Map(entries); }
  async scan() {}
  async read(path) {
    const f = this.files.get(path);
    return f ? new Uint8Array(await f.arrayBuffer()) : null;
  }
}

export class ZipSource {
  constructor(file) { this.file = file; this.kind = 'zip'; this.canWrite = false; this.files = new Map(); }
  async scan() {
    this.zip = await ZipReader.open(this.file);
    for (const [path, ent] of this.zip.entries) this.files.set(path, ent);
  }
  async read(path) { return this.files.has(path) ? this.zip.read(path) : null; }
}

// ---------- dimensions ----------

const REGION_RE = /^r\.(-?\d+)\.(-?\d+)\.mca$/;

/** Work out the dimension id from a region folder path (relative to the world root). */
export function dimensionForRegionDir(dir) {
  if (dir === 'region') return 'minecraft:overworld';
  if (dir === 'DIM-1/region') return 'minecraft:the_nether';
  if (dir === 'DIM1/region') return 'minecraft:the_end';
  let m = /^dimensions\/([^/]+)\/(.+)\/region$/.exec(dir);
  if (m) return `${m[1]}:${m[2]}`;
  m = /^(.+)\/region$/.exec(dir); // e.g. old mods: DIM7/region, or Bukkit world_nether/DIM-1/region
  return m ? m[1] : dir;
}

export const DIMENSION_LABELS = {
  'minecraft:overworld': 'Overworld',
  'minecraft:the_nether': 'The Nether',
  'minecraft:the_end': 'The End',
};

// ---------- world ----------

export class World {
  constructor(source) {
    this.source = source;
    this.root = '';
    this.level = null;
    this.dimensions = new Map(); // id -> { dir, regions: Map<"rx,rz", path> }
    this.regionCache = new Map(); // path -> RegionFile
    this.chunkCache = new Map(); // "dim|cx,cz" -> { info, root, region, lx, lz } | null
    this.dirtyRegions = new Set(); // paths
    this.players = [];
  }

  static async open(source) {
    const w = new World(source);
    await source.scan();
    await w.index();
    return w;
  }

  async index() {
    // The world root is the folder holding level.dat (shallowest one wins).
    const levels = [...this.source.files.keys()].filter((p) => p === 'level.dat' || p.endsWith('/level.dat'));
    levels.sort((a, b) => a.split('/').length - b.split('/').length);
    this.root = levels.length ? levels[0].slice(0, -'level.dat'.length) : '';

    for (const path of this.source.files.keys()) {
      if (!path.startsWith(this.root)) continue;
      const rel = path.slice(this.root.length);
      const parts = rel.split('/');
      const m = REGION_RE.exec(parts[parts.length - 1]);
      if (!m || parts[parts.length - 2] !== 'region') continue;
      const dir = parts.slice(0, -1).join('/');
      const id = dimensionForRegionDir(dir);
      if (!this.dimensions.has(id)) this.dimensions.set(id, { id, dir, regions: new Map() });
      this.dimensions.get(id).regions.set(`${m[1]},${m[2]}`, path);
    }
    if (!this.dimensions.size) {
      throw new Error('No region files found. Choose the world folder itself (the one containing level.dat and a "region" folder).');
    }

    const levelBytes = levels.length ? await this.source.read(levels[0]) : null;
    if (levelBytes) {
      try {
        const { data } = await decompress(levelBytes);
        this.level = parseNBT(data).root;
      } catch (e) {
        console.warn('level.dat unreadable', e);
      }
    }
    await this.readPlayers();
  }

  async readPlayers() {
    const paths = [...this.source.files.keys()].filter((p) => p.startsWith(this.root + 'playerdata/') && p.endsWith('.dat'));
    for (const p of paths.slice(0, 50)) {
      try {
        const { data } = await decompress(await this.source.read(p));
        const root = parseNBT(data).root;
        this.players.push({ name: p.split('/').pop().replace(/\.dat$/, ''), root });
      } catch { /* skip unreadable */ }
    }
    const single = this.level?.value.get('Data')?.value.get('Player');
    if (single) this.players.unshift({ name: 'Singleplayer (level.dat)', root: single });
  }

  get levelData() { return this.level?.value.get('Data') ?? null; }

  dimensionIds() {
    const order = ['minecraft:overworld', 'minecraft:the_nether', 'minecraft:the_end'];
    return [...this.dimensions.keys()].sort((a, b) => {
      const ia = order.indexOf(a), ib = order.indexOf(b);
      return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib) || a.localeCompare(b);
    });
  }

  async region(dim, rx, rz) {
    const d = this.dimensions.get(dim);
    const path = d?.regions.get(`${rx},${rz}`);
    if (!path) return null;
    if (this.regionCache.has(path)) return this.regionCache.get(path);
    const bytes = await this.source.read(path);
    const dirPath = path.slice(0, path.lastIndexOf('/') + 1);
    const region = new RegionFile(bytes, rx, rz, (cx, cz) => this.source.read(`${dirPath}c.${cx}.${cz}.mcc`));
    region.path = path;
    this.regionCache.set(path, region);
    this.evict();
    return region;
  }

  evict() {
    // Keep memory bounded: drop unmodified regions beyond the newest 24.
    const clean = [...this.regionCache.keys()].filter((p) => !this.dirtyRegions.has(p));
    for (const p of clean.slice(0, Math.max(0, clean.length - 24))) {
      this.regionCache.delete(p);
      for (const [k, c] of this.chunkCache) if (c?.region.path === p) this.chunkCache.delete(k);
    }
  }

  /** Parsed chunk containing block (x, z), or null if not generated. */
  async chunk(dim, cx, cz) {
    const key = `${dim}|${cx},${cz}`;
    if (this.chunkCache.has(key)) return this.chunkCache.get(key);
    const rx = Math.floor(cx / 32), rz = Math.floor(cz / 32);
    const region = await this.region(dim, rx, rz);
    let result = null;
    if (region?.hasChunk(cx & 31, cz & 31)) {
      const chunk = await region.readChunk(cx & 31, cz & 31);
      result = { ...chunk, info: chunkInfo(chunk.root), region, lx: cx & 31, lz: cz & 31, cx, cz };
    }
    this.chunkCache.set(key, result);
    return result;
  }

  async blockAt(dim, x, y, z) {
    const c = await this.chunk(dim, Math.floor(x / 16), Math.floor(z / 16));
    if (!c) return { generated: false };
    const { state, missingSection } = getBlock(c.info, x, y, z);
    return {
      generated: true, chunk: c, state, missingSection,
      blockEntity: findBlockEntity(c.info, x, y, z),
      biome: getBiome(c.info, x, y, z),
      range: yRange(c.info),
    };
  }

  markChunkDirty(c) {
    c.region.markModified(c.lx, c.lz, { root: c.root, compression: c.compression });
    this.dirtyRegions.add(c.region.path);
  }

  async setBlockAt(dim, x, y, z, state) {
    const c = await this.chunk(dim, Math.floor(x / 16), Math.floor(z / 16));
    if (!c) throw new Error('That chunk has not been generated yet, so there is nothing to edit there. Visit it in-game first.');
    const result = setBlock(c.info, x, y, z, state);
    this.markChunkDirty(c);
    return result;
  }

  async undoEdit(edit) {
    const c = await this.chunk(edit.dim, Math.floor(edit.x / 16), Math.floor(edit.z / 16));
    setBlock(c.info, edit.x, edit.y, edit.z, edit.before);
    restoreBlockEntity(c.info, edit.removedBlockEntity);
    this.markChunkDirty(c);
  }

  /** Serialise every modified region file: [{ path (relative to world root), data }]. */
  async changedFiles() {
    const out = [];
    for (const path of this.dirtyRegions) {
      const region = this.regionCache.get(path);
      out.push({ path, rel: path.slice(this.root.length), data: await region.serialize() });
    }
    return out;
  }

  /** After a successful save, the written bytes become the new baseline. */
  async commitSaved(files) {
    for (const f of files) {
      const old = this.regionCache.get(f.path);
      const region = new RegionFile(f.data, old.rx, old.rz, old.loadExternal);
      region.path = f.path;
      this.regionCache.set(f.path, region);
      for (const [k, c] of this.chunkCache) if (c?.region === old) this.chunkCache.delete(k);
    }
    this.dirtyRegions.clear();
  }
}

/** Read every file of a dropped folder (non-Chromium browsers). */
export async function readDroppedEntry(entry) {
  const files = new Map();
  const walk = async (ent, prefix, depth) => {
    if (ent.isFile) {
      const file = await new Promise((res, rej) => ent.file(res, rej));
      files.set(prefix + ent.name, file);
    } else if (ent.isDirectory && depth < 8) {
      const reader = ent.createReader();
      for (;;) {
        const batch = await new Promise((res, rej) => reader.readEntries(res, rej));
        if (!batch.length) break;
        for (const child of batch) await walk(child, prefix + ent.name + '/', depth + 1);
      }
    }
  };
  await walk(entry, '', 0);
  return files;
}
