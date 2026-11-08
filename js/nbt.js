// Minimal, dependency-free NBT (Named Binary Tag) reader/writer.
//
// Java Edition .dat files are big-endian NBT, usually gzip-compressed.
// Every tag is represented as a plain object: { type, value } where
//   BYTE/SHORT/INT      -> value: number
//   LONG                -> value: bigint
//   FLOAT/DOUBLE        -> value: number
//   STRING              -> value: string
//   BYTE_ARRAY          -> value: Int8Array
//   INT_ARRAY           -> value: Int32Array
//   LONG_ARRAY          -> value: BigInt64Array
//   LIST                -> value: tag[], plus elemType: number
//   COMPOUND            -> value: Map<string, tag>   (Map keeps key order)
//
// Unknown/modded data needs no special handling: every tag is kept exactly
// as read, so a load -> save round trip produces identical NBT.

export const T = Object.freeze({
  END: 0, BYTE: 1, SHORT: 2, INT: 3, LONG: 4, FLOAT: 5, DOUBLE: 6,
  BYTE_ARRAY: 7, STRING: 8, LIST: 9, COMPOUND: 10, INT_ARRAY: 11, LONG_ARRAY: 12,
});

export const TYPE_NAMES = [
  'End', 'Byte', 'Short', 'Int', 'Long', 'Float', 'Double',
  'Byte[]', 'String', 'List', 'Compound', 'Int[]', 'Long[]',
];

export const isNumericType = (t) => t >= T.BYTE && t <= T.DOUBLE;
export const isArrayType = (t) => t === T.BYTE_ARRAY || t === T.INT_ARRAY || t === T.LONG_ARRAY;
export const isContainerType = (t) => t === T.LIST || t === T.COMPOUND;

// ---------- Modified UTF-8 (Java DataOutput.writeUTF) ----------

function decodeMUTF8(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length;) {
    const a = bytes[i++];
    if (a < 0x80) {
      out += String.fromCharCode(a);
    } else if ((a & 0xe0) === 0xc0) {
      const b = bytes[i++];
      out += String.fromCharCode(((a & 0x1f) << 6) | (b & 0x3f));
    } else if ((a & 0xf0) === 0xe0) {
      const b = bytes[i++], c = bytes[i++];
      out += String.fromCharCode(((a & 0x0f) << 12) | ((b & 0x3f) << 6) | (c & 0x3f));
    } else {
      // Not valid MUTF-8, but some third-party tools write real 4-byte UTF-8.
      const b = bytes[i++], c = bytes[i++], d = bytes[i++];
      const cp = ((a & 0x07) << 18) | ((b & 0x3f) << 12) | ((c & 0x3f) << 6) | (d & 0x3f);
      out += String.fromCodePoint(cp);
    }
  }
  return out;
}

function encodeMUTF8(str) {
  const out = [];
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i); // UTF-16 code unit; surrogates are encoded separately
    if (c !== 0 && c < 0x80) {
      out.push(c);
    } else if (c < 0x800) {
      out.push(0xc0 | (c >> 6), 0x80 | (c & 0x3f));
    } else {
      out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 0x3f), 0x80 | (c & 0x3f));
    }
  }
  if (out.length > 0xffff) throw new Error('String too long for NBT (max 65535 bytes)');
  return Uint8Array.from(out);
}

// ---------- Reading ----------

class Reader {
  constructor(bytes) {
    this.bytes = bytes;
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.pos = 0;
  }
  need(n) {
    if (this.pos + n > this.bytes.length) {
      throw new Error(`Unexpected end of data at byte ${this.pos} (file truncated or not NBT)`);
    }
  }
  u8() { this.need(1); return this.view.getUint8(this.pos++); }
  i8() { this.need(1); return this.view.getInt8(this.pos++); }
  i16() { this.need(2); const v = this.view.getInt16(this.pos); this.pos += 2; return v; }
  u16() { this.need(2); const v = this.view.getUint16(this.pos); this.pos += 2; return v; }
  i32() { this.need(4); const v = this.view.getInt32(this.pos); this.pos += 4; return v; }
  i64() { this.need(8); const v = this.view.getBigInt64(this.pos); this.pos += 8; return v; }
  f32() { this.need(4); const v = this.view.getFloat32(this.pos); this.pos += 4; return v; }
  f64() { this.need(8); const v = this.view.getFloat64(this.pos); this.pos += 8; return v; }
  str() {
    const len = this.u16();
    this.need(len);
    const s = decodeMUTF8(this.bytes.subarray(this.pos, this.pos + len));
    this.pos += len;
    return s;
  }
  count() {
    const n = this.i32();
    if (n < 0) throw new Error(`Negative array/list length at byte ${this.pos - 4}`);
    return n;
  }

  payload(type, depth) {
    if (depth > 512) throw new Error('NBT nested too deeply');
    switch (type) {
      case T.BYTE: return { type, value: this.i8() };
      case T.SHORT: return { type, value: this.i16() };
      case T.INT: return { type, value: this.i32() };
      case T.LONG: return { type, value: this.i64() };
      case T.FLOAT: return { type, value: this.f32() };
      case T.DOUBLE: return { type, value: this.f64() };
      case T.STRING: return { type, value: this.str() };
      case T.BYTE_ARRAY: {
        const n = this.count(); this.need(n);
        const value = new Int8Array(n);
        for (let i = 0; i < n; i++) value[i] = this.view.getInt8(this.pos + i);
        this.pos += n;
        return { type, value };
      }
      case T.INT_ARRAY: {
        const n = this.count(); this.need(n * 4);
        const value = new Int32Array(n);
        for (let i = 0; i < n; i++) value[i] = this.i32();
        return { type, value };
      }
      case T.LONG_ARRAY: {
        const n = this.count(); this.need(n * 8);
        const value = new BigInt64Array(n);
        for (let i = 0; i < n; i++) value[i] = this.i64();
        return { type, value };
      }
      case T.LIST: {
        const elemType = this.u8();
        const n = this.count();
        if (elemType > 12) throw new Error(`Unknown list element type ${elemType}`);
        const value = [];
        for (let i = 0; i < n; i++) value.push(this.payload(elemType, depth + 1));
        return { type, elemType, value };
      }
      case T.COMPOUND: {
        const value = new Map();
        for (;;) {
          const t = this.u8();
          if (t === T.END) break;
          if (t > 12) throw new Error(`Unknown tag type ${t} at byte ${this.pos - 1}`);
          const name = this.str();
          value.set(name, this.payload(t, depth + 1));
        }
        return { type, value };
      }
      default:
        throw new Error(`Cannot read tag type ${type}`);
    }
  }
}

/** Parse uncompressed NBT bytes. Returns { name, root } where root is a compound tag. */
export function parseNBT(bytes) {
  const r = new Reader(bytes);
  const type = r.u8();
  if (type !== T.COMPOUND) {
    throw new Error(`Root tag is not a Compound (got type ${type}). Is this really an NBT .dat file?`);
  }
  const name = r.str();
  const root = r.payload(T.COMPOUND, 0);
  return { name, root, trailingBytes: bytes.length - r.pos };
}

// ---------- Writing ----------

class Writer {
  constructor() {
    this.buf = new Uint8Array(1 << 16);
    this.view = new DataView(this.buf.buffer);
    this.pos = 0;
  }
  ensure(n) {
    if (this.pos + n <= this.buf.length) return;
    let size = this.buf.length * 2;
    while (size < this.pos + n) size *= 2;
    const next = new Uint8Array(size);
    next.set(this.buf.subarray(0, this.pos));
    this.buf = next;
    this.view = new DataView(next.buffer);
  }
  u8(v) { this.ensure(1); this.view.setUint8(this.pos++, v); }
  i8(v) { this.ensure(1); this.view.setInt8(this.pos++, v); }
  i16(v) { this.ensure(2); this.view.setInt16(this.pos, v); this.pos += 2; }
  u16(v) { this.ensure(2); this.view.setUint16(this.pos, v); this.pos += 2; }
  i32(v) { this.ensure(4); this.view.setInt32(this.pos, v); this.pos += 4; }
  i64(v) { this.ensure(8); this.view.setBigInt64(this.pos, BigInt.asIntN(64, BigInt(v))); this.pos += 8; }
  f32(v) { this.ensure(4); this.view.setFloat32(this.pos, v); this.pos += 4; }
  f64(v) { this.ensure(8); this.view.setFloat64(this.pos, v); this.pos += 8; }
  raw(bytes) { this.ensure(bytes.length); this.buf.set(bytes, this.pos); this.pos += bytes.length; }
  str(s) { const b = encodeMUTF8(s); this.u16(b.length); this.raw(b); }

  payload(tag) {
    const v = tag.value;
    switch (tag.type) {
      case T.BYTE: return this.i8(v);
      case T.SHORT: return this.i16(v);
      case T.INT: return this.i32(v);
      case T.LONG: return this.i64(v);
      case T.FLOAT: return this.f32(v);
      case T.DOUBLE: return this.f64(v);
      case T.STRING: return this.str(v);
      case T.BYTE_ARRAY: this.i32(v.length); for (const x of v) this.i8(x); return;
      case T.INT_ARRAY: this.i32(v.length); for (const x of v) this.i32(x); return;
      case T.LONG_ARRAY: this.i32(v.length); for (const x of v) this.i64(x); return;
      case T.LIST: {
        const elemType = v.length === 0 ? (tag.elemType ?? T.END) : v[0].type;
        for (const el of v) {
          if (el.type !== elemType) {
            throw new Error(`List contains mixed types (${TYPE_NAMES[elemType]} and ${TYPE_NAMES[el.type]})`);
          }
        }
        this.u8(elemType);
        this.i32(v.length);
        for (const el of v) this.payload(el);
        return;
      }
      case T.COMPOUND:
        for (const [name, child] of v) {
          this.u8(child.type);
          this.str(name);
          this.payload(child);
        }
        this.u8(T.END);
        return;
      default:
        throw new Error(`Cannot write tag type ${tag.type}`);
    }
  }
}

/** Serialise a root compound back to uncompressed NBT bytes. */
export function writeNBT(root, name = '') {
  const w = new Writer();
  w.u8(T.COMPOUND);
  w.str(name);
  w.payload(root);
  return w.buf.slice(0, w.pos);
}

// ---------- Helpers ----------

export function cloneTag(tag) {
  switch (tag.type) {
    case T.BYTE_ARRAY: return { type: tag.type, value: new Int8Array(tag.value) };
    case T.INT_ARRAY: return { type: tag.type, value: new Int32Array(tag.value) };
    case T.LONG_ARRAY: return { type: tag.type, value: new BigInt64Array(tag.value) };
    case T.LIST: return { type: tag.type, elemType: tag.elemType, value: tag.value.map(cloneTag) };
    case T.COMPOUND: return { type: tag.type, value: new Map([...tag.value].map(([k, v]) => [k, cloneTag(v)])) };
    default: return { type: tag.type, value: tag.value };
  }
}

/** Default (empty/zero) value for a new tag of the given type. */
export function defaultTag(type, elemType = T.END) {
  switch (type) {
    case T.BYTE: case T.SHORT: case T.INT: case T.FLOAT: case T.DOUBLE: return { type, value: 0 };
    case T.LONG: return { type, value: 0n };
    case T.STRING: return { type, value: '' };
    case T.BYTE_ARRAY: return { type, value: new Int8Array(0) };
    case T.INT_ARRAY: return { type, value: new Int32Array(0) };
    case T.LONG_ARRAY: return { type, value: new BigInt64Array(0) };
    case T.LIST: return { type, elemType, value: [] };
    case T.COMPOUND: return { type, value: new Map() };
    default: throw new Error(`No default for type ${type}`);
  }
}

/** Follow a path of compound keys / list indices. Returns undefined if missing. */
export function getPath(root, path) {
  let cur = root;
  for (const key of path) {
    if (!cur) return undefined;
    if (cur.type === T.COMPOUND) cur = cur.value.get(String(key));
    else if (cur.type === T.LIST) cur = cur.value[Number(key)];
    else return undefined;
  }
  return cur;
}

/** Coerce a user-entered value into a valid value for a numeric tag type. */
export function coerceNumber(type, input) {
  const s = String(input).trim();
  if (type === T.LONG) {
    const big = BigInt(s.replace(/[lL]$/, ''));
    return BigInt.asIntN(64, big);
  }
  const n = Number(s);
  if (!Number.isFinite(n) && !/^[+-]?(Infinity|NaN)$/.test(s)) throw new Error(`"${s}" is not a number`);
  switch (type) {
    case T.BYTE: return clampInt(n, -128, 127);
    case T.SHORT: return clampInt(n, -32768, 32767);
    case T.INT: return clampInt(n, -2147483648, 2147483647);
    case T.FLOAT: return Math.fround(n);
    case T.DOUBLE: return n;
    default: throw new Error(`Type ${TYPE_NAMES[type]} is not numeric`);
  }
}

function clampInt(n, min, max) {
  if (!Number.isInteger(n)) throw new Error(`${n} must be a whole number`);
  if (n < min || n > max) throw new Error(`${n} is out of range (${min} to ${max})`);
  return n;
}
