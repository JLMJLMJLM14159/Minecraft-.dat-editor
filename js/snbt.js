// SNBT (stringified NBT) - the text format used by /data and /give.
// Used for "edit as text" on any subtree, which is the escape hatch for
// modded data the editor has no dedicated UI for.

import { T } from './nbt.js';

const SAFE_KEY = /^[A-Za-z0-9._+-]+$/;

function quote(s) {
  const q = s.includes('"') && !s.includes("'") ? "'" : '"';
  let out = q;
  for (const ch of s) {
    if (ch === '\\') out += '\\\\';
    else if (ch === q) out += '\\' + q;
    else if (ch === '\n') out += '\\n';
    else if (ch === '\r') out += '\\r';
    else if (ch === '\t') out += '\\t';
    else out += ch;
  }
  return out + q;
}

function fmtFloat(n) {
  if (Number.isNaN(n)) return 'NaN';
  if (n === Infinity) return 'Infinity';
  if (n === -Infinity) return '-Infinity';
  return String(n);
}

/** Shortest decimal string that round-trips through float32. */
function fmtFloat32(n) {
  if (!Number.isFinite(n)) return fmtFloat(n);
  for (let p = 1; p <= 9; p++) {
    const s = String(Number(n.toPrecision(p)));
    if (Math.fround(Number(s)) === n) return s;
  }
  return String(n);
}

/**
 * Convert a tag to SNBT text.
 * @param {object} tag
 * @param {{indent?: number}} opts  indent > 0 pretty-prints.
 */
export function toSNBT(tag, opts = {}) {
  const indent = opts.indent ?? 0;
  const pad = (d) => (indent ? '\n' + ' '.repeat(indent * d) : '');
  const sep = indent ? ', ' : ',';

  const walk = (t, depth) => {
    switch (t.type) {
      case T.BYTE: return `${t.value}b`;
      case T.SHORT: return `${t.value}s`;
      case T.INT: return String(t.value);
      case T.LONG: return `${t.value}L`;
      case T.FLOAT: return `${fmtFloat32(t.value)}f`;
      case T.DOUBLE: return `${fmtFloat(t.value)}d`;
      case T.STRING: return quote(t.value);
      case T.BYTE_ARRAY: return `[B;${[...t.value].map((x) => x + 'B').join(sep)}]`;
      case T.INT_ARRAY: return `[I;${[...t.value].join(sep)}]`;
      case T.LONG_ARRAY: return `[L;${[...t.value].map((x) => x + 'L').join(sep)}]`;
      case T.LIST: {
        if (t.value.length === 0) return '[]';
        const simple = t.value.every((el) => el.type !== T.COMPOUND && el.type !== T.LIST);
        if (simple || !indent) return `[${t.value.map((el) => walk(el, depth + 1)).join(sep)}]`;
        return `[${t.value.map((el) => pad(depth + 1) + walk(el, depth + 1)).join(',')}${pad(depth)}]`;
      }
      case T.COMPOUND: {
        if (t.value.size === 0) return '{}';
        const parts = [...t.value].map(([k, v]) =>
          `${pad(depth + 1)}${SAFE_KEY.test(k) ? k : quote(k)}:${indent ? ' ' : ''}${walk(v, depth + 1)}`);
        return `{${parts.join(',')}${pad(depth)}}`;
      }
      default: throw new Error(`Unknown tag type ${t.type}`);
    }
  };
  return walk(tag, 0);
}

// ---------- Parser ----------

const NUM_PATTERNS = [
  [/^[-+]?\d+[bB]$/, T.BYTE],
  [/^[-+]?\d+[sS]$/, T.SHORT],
  [/^[-+]?\d+[lL]$/, T.LONG],
  [/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?[fF]$/, T.FLOAT],
  [/^[-+]?(\d+\.?\d*|\.\d+)([eE][-+]?\d+)?[dD]$/, T.DOUBLE],
  [/^[-+]?\d+$/, T.INT],
  [/^[-+]?(\d+\.\d*|\.\d+|\d+[eE][-+]?\d+|\d+\.\d*[eE][-+]?\d+|\.\d+[eE][-+]?\d+)$/, T.DOUBLE],
];

const RANGES = {
  [T.BYTE]: [-128, 127],
  [T.SHORT]: [-32768, 32767],
  [T.INT]: [-2147483648, 2147483647],
};

class Parser {
  constructor(src) { this.s = src; this.i = 0; }

  error(msg) {
    const before = this.s.slice(0, this.i);
    const line = before.split('\n').length;
    const col = this.i - before.lastIndexOf('\n');
    return new Error(`${msg} (line ${line}, column ${col})`);
  }
  ws() { while (this.i < this.s.length && /\s/.test(this.s[this.i])) this.i++; }
  peek() { this.ws(); return this.s[this.i]; }
  expect(ch) {
    if (this.peek() !== ch) throw this.error(`Expected '${ch}' but found '${this.s[this.i] ?? 'end of input'}'`);
    this.i++;
  }

  quoted() {
    const q = this.s[this.i++];
    let out = '';
    while (this.i < this.s.length) {
      const ch = this.s[this.i++];
      if (ch === q) return out;
      if (ch === '\\') {
        const e = this.s[this.i++];
        if (e === 'n') out += '\n';
        else if (e === 't') out += '\t';
        else if (e === 'r') out += '\r';
        else if (e === 'u') { out += String.fromCharCode(parseInt(this.s.slice(this.i, this.i + 4), 16)); this.i += 4; }
        else out += e;
      } else out += ch;
    }
    throw this.error('Unterminated string');
  }

  unquoted() {
    const start = this.i;
    while (this.i < this.s.length && SAFE_KEY.test(this.s[this.i])) this.i++;
    if (start === this.i) throw this.error(`Unexpected character '${this.s[this.i] ?? 'end of input'}'`);
    return this.s.slice(start, this.i);
  }

  key() {
    const c = this.peek();
    return c === '"' || c === "'" ? this.quoted() : this.unquoted();
  }

  value() {
    const c = this.peek();
    if (c === '{') return this.compound();
    if (c === '[') return this.listOrArray();
    if (c === '"' || c === "'") return { type: T.STRING, value: this.quoted() };
    return this.scalar(this.unquoted());
  }

  scalar(tok) {
    if (tok === 'true') return { type: T.BYTE, value: 1 };
    if (tok === 'false') return { type: T.BYTE, value: 0 };
    for (const [re, type] of NUM_PATTERNS) {
      if (!re.test(tok)) continue;
      const body = /[bBsSlLfFdD]$/.test(tok) && type !== T.INT ? tok.slice(0, -1) : tok;
      if (type === T.LONG) return { type, value: BigInt.asIntN(64, BigInt(body)) };
      const n = Number(body);
      if (RANGES[type]) {
        const [min, max] = RANGES[type];
        if (n < min || n > max) {
          if (type === T.INT) break; // fall through to plain string like vanilla
          throw this.error(`${tok} is out of range for ${type === T.BYTE ? 'Byte' : 'Short'}`);
        }
      }
      return { type, value: type === T.FLOAT ? Math.fround(n) : n };
    }
    return { type: T.STRING, value: tok };
  }

  compound() {
    this.expect('{');
    const value = new Map();
    if (this.peek() === '}') { this.i++; return { type: T.COMPOUND, value }; }
    for (;;) {
      const k = this.key();
      this.expect(':');
      value.set(k, this.value());
      const c = this.peek();
      if (c === ',') { this.i++; if (this.peek() === '}') { this.i++; break; } continue; }
      if (c === '}') { this.i++; break; }
      throw this.error(`Expected ',' or '}' in compound`);
    }
    return { type: T.COMPOUND, value };
  }

  listOrArray() {
    this.expect('[');
    const m = /^\s*([BIL])\s*;/.exec(this.s.slice(this.i));
    if (m) {
      this.i += m[0].length;
      return this.typedArray(m[1]);
    }
    const items = [];
    if (this.peek() === ']') { this.i++; return { type: T.LIST, elemType: T.END, value: items }; }
    for (;;) {
      items.push(this.value());
      const c = this.peek();
      if (c === ',') { this.i++; if (this.peek() === ']') { this.i++; break; } continue; }
      if (c === ']') { this.i++; break; }
      throw this.error(`Expected ',' or ']' in list`);
    }
    const elemType = items[0].type;
    if (items.some((x) => x.type !== elemType)) throw this.error('All elements of a list must be the same type');
    return { type: T.LIST, elemType, value: items };
  }

  typedArray(kind) {
    const nums = [];
    if (this.peek() !== ']') {
      for (;;) {
        const tok = this.unquoted();
        nums.push(tok);
        const c = this.peek();
        if (c === ',') { this.i++; if (this.peek() === ']') break; continue; }
        if (c === ']') break;
        throw this.error(`Expected ',' or ']' in array`);
      }
    }
    this.expect(']');
    const strip = (t) => t.replace(/[bBlL]$/, '');
    if (kind === 'B') return { type: T.BYTE_ARRAY, value: Int8Array.from(nums, (t) => this.intIn(strip(t), -128, 127)) };
    if (kind === 'I') return { type: T.INT_ARRAY, value: Int32Array.from(nums, (t) => this.intIn(t, -2147483648, 2147483647)) };
    return { type: T.LONG_ARRAY, value: BigInt64Array.from(nums, (t) => BigInt.asIntN(64, BigInt(strip(t)))) };
  }

  intIn(tok, min, max) {
    if (!/^[-+]?\d+$/.test(tok)) throw this.error(`"${tok}" is not a whole number`);
    const n = Number(tok);
    if (n < min || n > max) throw this.error(`${tok} out of range`);
    return n;
  }
}

/** Parse SNBT text into a tag. Throws Error with line/column on bad input. */
export function parseSNBT(src) {
  const p = new Parser(src);
  const v = p.value();
  p.ws();
  if (p.i < src.length) throw p.error('Unexpected text after value');
  return v;
}
