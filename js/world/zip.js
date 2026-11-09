// Minimal ZIP support.
//  - ZipReader reads entries lazily from a File/Blob, so a multi-GB world zip
//    is never loaded into memory at once. It supports stored and deflated
//    entries and ZIP64.
//  - makeZip() builds a small "stored" zip (used for "download changed files").

const SIG_EOCD = 0x06054b50;
const SIG_EOCD64 = 0x06064b50;
const SIG_EOCD64_LOC = 0x07064b50;
const SIG_CENTRAL = 0x02014b50;
const SIG_LOCAL = 0x04034b50;

async function readSlice(blob, start, end) {
  return new Uint8Array(await blob.slice(start, end).arrayBuffer());
}

function u64(view, off) {
  return Number(view.getBigUint64(off, true));
}

export class ZipReader {
  constructor(blob) {
    this.blob = blob;
    this.entries = new Map(); // path -> { offset, compSize, size, method }
  }

  static async open(blob) {
    const z = new ZipReader(blob);
    await z.readDirectory();
    return z;
  }

  async readDirectory() {
    const size = this.blob.size;
    const tailLen = Math.min(size, 65557);
    const tail = await readSlice(this.blob, size - tailLen, size);
    const tv = new DataView(tail.buffer);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tv.getUint32(i, true) === SIG_EOCD) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('Not a zip file (no end-of-directory record found)');

    let count = tv.getUint16(eocd + 10, true);
    let cdSize = tv.getUint32(eocd + 12, true);
    let cdOffset = tv.getUint32(eocd + 16, true);

    // ZIP64
    if (count === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
      const loc = eocd - 20;
      if (loc < 0 || tv.getUint32(loc, true) !== SIG_EOCD64_LOC) throw new Error('Broken ZIP64 archive');
      const eocd64Off = u64(tv, loc + 8);
      const rec = await readSlice(this.blob, eocd64Off, eocd64Off + 56);
      const rv = new DataView(rec.buffer);
      if (rv.getUint32(0, true) !== SIG_EOCD64) throw new Error('Broken ZIP64 end record');
      count = u64(rv, 32);
      cdSize = u64(rv, 40);
      cdOffset = u64(rv, 48);
    }

    const cd = await readSlice(this.blob, cdOffset, cdOffset + cdSize);
    const v = new DataView(cd.buffer);
    const dec = new TextDecoder();
    let p = 0;
    for (let n = 0; n < count; n++) {
      if (v.getUint32(p, true) !== SIG_CENTRAL) throw new Error('Corrupt zip central directory');
      const flags = v.getUint16(p + 8, true);
      const method = v.getUint16(p + 10, true);
      let compSize = v.getUint32(p + 20, true);
      let size = v.getUint32(p + 24, true);
      const nameLen = v.getUint16(p + 28, true);
      const extraLen = v.getUint16(p + 30, true);
      const commentLen = v.getUint16(p + 32, true);
      let offset = v.getUint32(p + 42, true);
      const nameBytes = cd.subarray(p + 46, p + 46 + nameLen);
      const name = (flags & 0x800) ? dec.decode(nameBytes) : decodeCp437(nameBytes);

      // ZIP64 extra field
      let e = p + 46 + nameLen;
      const eEnd = e + extraLen;
      while (e + 4 <= eEnd) {
        const id = v.getUint16(e, true);
        const len = v.getUint16(e + 2, true);
        if (id === 0x0001) {
          let q = e + 4;
          if (size === 0xffffffff) { size = u64(v, q); q += 8; }
          if (compSize === 0xffffffff) { compSize = u64(v, q); q += 8; }
          if (offset === 0xffffffff) { offset = u64(v, q); q += 8; }
        }
        e += 4 + len;
      }
      if (!name.endsWith('/')) {
        this.entries.set(name.replace(/\\/g, '/'), { offset, compSize, size, method, encrypted: !!(flags & 1) });
      }
      p += 46 + nameLen + extraLen + commentLen;
    }
  }

  async read(path) {
    const ent = this.entries.get(path);
    if (!ent) throw new Error(`${path} is not in the zip`);
    if (ent.encrypted) throw new Error(`${path} is encrypted; password-protected zips aren't supported`);
    const hdr = await readSlice(this.blob, ent.offset, ent.offset + 30);
    const hv = new DataView(hdr.buffer);
    if (hv.getUint32(0, true) !== SIG_LOCAL) throw new Error(`Corrupt zip entry ${path}`);
    const start = ent.offset + 30 + hv.getUint16(26, true) + hv.getUint16(28, true);
    const blob = this.blob.slice(start, start + ent.compSize);
    if (ent.method === 0) return new Uint8Array(await blob.arrayBuffer());
    if (ent.method === 8) {
      const res = new Response(blob.stream().pipeThrough(new DecompressionStream('deflate-raw')));
      return new Uint8Array(await res.arrayBuffer());
    }
    throw new Error(`${path} uses unsupported zip compression method ${ent.method}`);
  }
}

function decodeCp437(bytes) {
  // Good enough for world files, which use ASCII names.
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return s;
}

// ---------- writer ----------

let CRC_TABLE = null;
export function crc32(bytes) {
  if (!CRC_TABLE) {
    CRC_TABLE = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      CRC_TABLE[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * Build an uncompressed zip from [{ path, data: Uint8Array }].
 * Returns a Uint8Array. Intended for small archives (< 4 GB, < 65535 files).
 */
export function makeZip(files) {
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let offset = 0;
  const now = new Date();
  const dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();

  for (const f of files) {
    const name = enc.encode(f.path);
    const crc = crc32(f.data);
    const local = new Uint8Array(30 + name.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, SIG_LOCAL, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x800, true); // UTF-8 names
    lv.setUint16(8, 0, true); // stored
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, f.data.length, true);
    lv.setUint32(22, f.data.length, true);
    lv.setUint16(26, name.length, true);
    local.set(name, 30);

    const cen = new Uint8Array(46 + name.length);
    const cv = new DataView(cen.buffer);
    cv.setUint32(0, SIG_CENTRAL, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, f.data.length, true);
    cv.setUint32(24, f.data.length, true);
    cv.setUint16(28, name.length, true);
    cv.setUint32(42, offset, true);
    cen.set(name, 46);

    parts.push(local, f.data);
    central.push(cen);
    offset += local.length + f.data.length;
  }
  const cdSize = central.reduce((a, c) => a + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, SIG_EOCD, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);

  const out = new Uint8Array(offset + cdSize + 22);
  let p = 0;
  for (const part of [...parts, ...central, end]) { out.set(part, p); p += part.length; }
  return out;
}
