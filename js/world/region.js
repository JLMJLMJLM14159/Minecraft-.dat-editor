// Anvil region files (r.<rx>.<rz>.mca): 32x32 chunks per file.
//
// Layout: 4 KiB of chunk locations (3-byte sector offset + 1-byte sector
// count), 4 KiB of timestamps, then chunk payloads, each padded to 4 KiB
// sectors. A payload is: int32 length, byte compression type, data.
// Compression types: 1 gzip, 2 zlib, 3 none, 4 LZ4 (1.20.5+ option),
// 127 custom. Bit 128 means the chunk is too large and lives in an external
// c.<cx>.<cz>.mcc file next to the region file.

import { parseNBT, writeNBT } from '../nbt.js';
import { decompress, compress } from '../compression.js';

const SECTOR = 4096;
const COMPRESSION_NAMES = { 1: 'gzip', 2: 'zlib', 3: 'none', 4: 'LZ4', 127: 'custom' };

export class RegionFile {
  /**
   * @param {Uint8Array} bytes
   * @param {(cx:number, cz:number) => Promise<Uint8Array|null>} [loadExternal] reads c.X.Z.mcc
   */
  constructor(bytes, rx, rz, loadExternal) {
    this.bytes = bytes;
    this.rx = rx;
    this.rz = rz;
    this.loadExternal = loadExternal;
    this.modified = new Map(); // index -> { root, compression }
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (bytes.length > 0 && bytes.length < 2 * SECTOR) {
      throw new Error(`Region file r.${rx}.${rz}.mca is truncated (${bytes.length} bytes)`);
    }
  }

  static index(lx, lz) { return (lx & 31) + (lz & 31) * 32; }

  location(i) {
    if (this.bytes.length === 0) return null;
    const loc = this.view.getUint32(i * 4);
    const offset = loc >>> 8;
    const count = loc & 0xff;
    if (offset === 0 && count === 0) return null;
    return { offset, count };
  }

  timestamp(i) {
    return this.bytes.length ? this.view.getUint32(SECTOR + i * 4) : 0;
  }

  hasChunk(lx, lz) {
    const i = RegionFile.index(lx, lz);
    return this.modified.has(i) || !!this.location(i);
  }

  /** Raw stored payload (length prefix + type + data) for an unmodified chunk. */
  rawPayload(i) {
    const loc = this.location(i);
    if (!loc) return null;
    const start = loc.offset * SECTOR;
    if (start + 5 > this.bytes.length) throw new Error(`Chunk ${i} points past the end of the region file`);
    const len = this.view.getUint32(start);
    if (len < 1 || start + 4 + len > this.bytes.length) throw new Error(`Chunk ${i} has a bad length (${len})`);
    return this.bytes.subarray(start, start + 4 + len);
  }

  /**
   * Read and parse a chunk. Returns { root, compression } or null if the chunk
   * has never been generated.
   */
  async readChunk(lx, lz) {
    const i = RegionFile.index(lx, lz);
    if (this.modified.has(i)) return this.modified.get(i);
    const payload = this.rawPayload(i);
    if (!payload) return null;
    let type = payload[4];
    let data = payload.subarray(5);
    if (type & 128) {
      type &= 127;
      const cx = this.rx * 32 + (lx & 31);
      const cz = this.rz * 32 + (lz & 31);
      data = this.loadExternal ? await this.loadExternal(cx, cz) : null;
      if (!data) throw new Error(`Chunk ${cx}, ${cz} is stored in a separate c.${cx}.${cz}.mcc file that wasn't found`);
    }
    if (type === 4) throw new Error('This chunk uses LZ4 compression (region-file-compression=lz4), which this editor can\'t read yet');
    if (type === 127) throw new Error('This chunk uses a custom compression format added by a mod');
    if (![1, 2, 3].includes(type)) throw new Error(`Unknown chunk compression type ${type}`);
    const { data: raw } = await decompress(data);
    const { root } = parseNBT(raw);
    return { root, compression: type };
  }

  /** Mark a chunk as changed; it is re-encoded when the region is serialised. */
  markModified(lx, lz, chunk) {
    this.modified.set(RegionFile.index(lx, lz), chunk);
  }

  get isModified() { return this.modified.size > 0; }

  /** Build a new region file containing the modified chunks. */
  async serialize() {
    const payloads = new Array(1024).fill(null);
    for (let i = 0; i < 1024; i++) {
      const mod = this.modified.get(i);
      if (mod) {
        // LZ4/custom chunks can't be re-encoded in that format; zlib is always accepted.
        const type = [1, 2, 3].includes(mod.compression) ? mod.compression : 2;
        const nbt = writeNBT(mod.root);
        const data = await compress(nbt, { 1: 'gzip', 2: 'zlib', 3: 'none' }[type]);
        const p = new Uint8Array(5 + data.length);
        new DataView(p.buffer).setUint32(0, data.length + 1);
        p[4] = type;
        p.set(data, 5);
        payloads[i] = p;
      } else {
        payloads[i] = this.rawPayload(i);
      }
    }
    let sectors = 2;
    const layout = payloads.map((p) => {
      if (!p) return null;
      const count = Math.ceil(p.length / SECTOR);
      if (count > 255) throw new Error('A chunk grew larger than 1 MB, which needs an external .mcc file (not supported)');
      const at = sectors;
      sectors += count;
      return { at, count };
    });
    const out = new Uint8Array(sectors * SECTOR);
    const ov = new DataView(out.buffer);
    const now = Math.floor(Date.now() / 1000);
    for (let i = 0; i < 1024; i++) {
      const l = layout[i];
      if (!l) continue;
      ov.setUint32(i * 4, (l.at << 8) | l.count);
      ov.setUint32(SECTOR + i * 4, this.modified.has(i) ? now : this.timestamp(i));
      out.set(payloads[i], l.at * SECTOR);
    }
    return out;
  }
}

export function compressionName(type) {
  return COMPRESSION_NAMES[type] ?? `type ${type}`;
}
