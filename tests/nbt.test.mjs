// Run with: node --test tests/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { T, parseNBT, writeNBT, coerceNumber, cloneTag, getPath } from '../js/nbt.js';
import { toSNBT, parseSNBT } from '../js/snbt.js';
import { compress, decompress, detectCompression } from '../js/compression.js';

const here = dirname(fileURLToPath(import.meta.url));

test('every tag type round-trips through binary NBT', () => {
  const src = `{b:-5b,s:300s,i:-70000,l:-9000000000000000000L,f:0.1f,d:3.14159d,str:"héllo \\"world\\" 😀",
    ba:[B;1B,-2B],ia:[I;1,-2,2147483647],la:[L;-1L,9223372036854775807L],
    list:[{a:1},{b:"x"}],empty:[],nested:{deep:{deeper:[[1,2],[3]]}},"weird key:x":1b}`;
  const tag = parseSNBT(src);
  const bytes = writeNBT(tag);
  const back = parseNBT(bytes);
  assert.equal(toSNBT(back.root), toSNBT(tag));
  assert.deepEqual(writeNBT(back.root), bytes);
});

test('modified UTF-8: null char and supplementary characters', () => {
  const tag = { type: T.COMPOUND, value: new Map([['s', { type: T.STRING, value: 'a\u0000b😀' }]]) };
  const bytes = writeNBT(tag);
  // \u0000 must be encoded as C0 80, emoji as two 3-byte surrogates
  assert.ok(bytes.includes(0xc0));
  assert.equal(parseNBT(bytes).root.value.get('s').value, 'a\u0000b😀');
});

test('sample player file round-trips byte-for-byte (uncompressed)', () => {
  const raw = gunzipSync(readFileSync(join(here, '..', 'examples', 'sample_player.dat')));
  const { root, name } = parseNBT(new Uint8Array(raw));
  assert.deepEqual(Buffer.from(writeNBT(root, name)), raw);
  assert.equal(getPath(root, ['ForgeCaps', 'ars_nouveau:mana', 'current']).value, 87.5);
});

test('gzip / zlib / raw detection and round trip', async () => {
  const bytes = writeNBT(parseSNBT('{a:1}'));
  assert.equal(detectCompression(bytes), 'none');
  for (const kind of ['gzip', 'zlib']) {
    const c = await compress(bytes, kind);
    assert.equal(detectCompression(c), kind);
    const d = await decompress(c);
    assert.equal(d.kind, kind);
    assert.deepEqual(d.data, bytes);
  }
});

test('coerceNumber validates ranges and types', () => {
  assert.equal(coerceNumber(T.BYTE, '127'), 127);
  assert.throws(() => coerceNumber(T.BYTE, '128'));
  assert.throws(() => coerceNumber(T.INT, '1.5'));
  assert.equal(coerceNumber(T.LONG, '123L'), 123n);
  assert.equal(coerceNumber(T.FLOAT, '0.1'), Math.fround(0.1));
  assert.throws(() => coerceNumber(T.DOUBLE, 'abc'));
});

test('SNBT parser: types, errors and edge cases', () => {
  assert.equal(parseSNBT('1b').type, T.BYTE);
  assert.equal(parseSNBT('true').value, 1);
  assert.equal(parseSNBT('1.5').type, T.DOUBLE);
  assert.equal(parseSNBT('1e3').type, T.DOUBLE);
  assert.equal(parseSNBT('2f').type, T.FLOAT);
  assert.equal(parseSNBT('abc').type, T.STRING);
  assert.equal(parseSNBT("'it\\'s'").value, "it's");
  assert.equal(parseSNBT('{a:1,}').value.get('a').value, 1);
  assert.throws(() => parseSNBT('[1,"a"]'), /same type/);
  assert.throws(() => parseSNBT('{a:1'), /line 1/);
  assert.throws(() => parseSNBT('300b'), /out of range/);
});

test('float SNBT output is short and exact', () => {
  assert.equal(toSNBT({ type: T.FLOAT, value: Math.fround(0.1) }), '0.1f');
  const t = parseSNBT(toSNBT({ type: T.FLOAT, value: Math.fround(17.3) }));
  assert.equal(t.value, Math.fround(17.3));
});

test('cloneTag is deep', () => {
  const a = parseSNBT('{x:[{y:[I;1]}]}');
  const b = cloneTag(a);
  b.value.get('x').value[0].value.get('y').value[0] = 99;
  assert.equal(a.value.get('x').value[0].value.get('y').value[0], 1);
});

test('rejects non-NBT input clearly', () => {
  assert.throws(() => parseNBT(new TextEncoder().encode('hello')), /not a Compound/);
  assert.throws(() => parseNBT(Uint8Array.from([10, 0, 0, 1])), /Unexpected end/);
});
