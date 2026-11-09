// Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { ZipReader, makeZip, crc32 } from '../js/world/zip.js';
import { RegionFile } from '../js/world/region.js';
import { chunkInfo, getBlock, setBlock, pack, unpack, parseState, formatState, findBlockEntity, restoreBlockEntity } from '../js/world/chunk.js';
import { World, ZipSource, dimensionForRegionDir } from '../js/world/world.js';

const here = dirname(fileURLToPath(import.meta.url));
const sampleZip = () => new Blob([readFileSync(join(here, '..', 'examples', 'sample_world.zip'))]);

test('bit packing matches the known Minecraft layouts', () => {
  // 1.16+: 4 bits, 16 values per long, value i at bit i*4
  const v = Uint16Array.from({ length: 16 }, (_, i) => i);
  assert.equal(BigInt.asUintN(64, pack(v, 4, false)[0]), 0xfedcba9876543210n);
  // 1.16+ with 5 bits: 12 values per long, top 4 bits unused
  const five = Uint16Array.from({ length: 13 }, () => 31);
  const p5 = pack(five, 5, false);
  assert.equal(p5.length, 2);
  assert.equal(BigInt.asUintN(64, p5[0]), (1n << 60n) - 1n);
  assert.equal(BigInt.asUintN(64, p5[1]), 31n);
  // pre-1.16 spanning: 5-bit values cross the long boundary
  const span = pack(five, 5, true);
  assert.equal(span.length, 2);
  assert.equal(BigInt.asUintN(64, span[0]), 0xffffffffffffffffn);
  assert.equal(BigInt.asUintN(64, span[1]), 1n);
  for (const s of [false, true]) {
    const rnd = Uint16Array.from({ length: 4096 }, (_, i) => (i * 7919) % 300);
    assert.deepEqual(unpack(pack(rnd, 9, s), 9, 4096, s), rnd);
  }
});

test('block state text format', () => {
  assert.deepEqual(parseState('oak_stairs[facing=east, half=bottom]'), { name: 'minecraft:oak_stairs', properties: { facing: 'east', half: 'bottom' } });
  assert.equal(formatState(parseState('create:andesite_casing')), 'create:andesite_casing');
  assert.throws(() => parseState('stone[bad]'));
  assert.throws(() => parseState('two words'));
});

test('zip reader reads what the zip writer writes', async () => {
  const files = [{ path: 'a/b.txt', data: new TextEncoder().encode('hello') }, { path: 'c.bin', data: new Uint8Array([1, 2, 3]) }];
  const z = await ZipReader.open(new Blob([makeZip(files)]));
  assert.deepEqual([...z.entries.keys()], ['a/b.txt', 'c.bin']);
  assert.equal(new TextDecoder().decode(await z.read('a/b.txt')), 'hello');
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

test('dimension folders', () => {
  assert.equal(dimensionForRegionDir('region'), 'minecraft:overworld');
  assert.equal(dimensionForRegionDir('DIM-1/region'), 'minecraft:the_nether');
  assert.equal(dimensionForRegionDir('DIM1/region'), 'minecraft:the_end');
  assert.equal(dimensionForRegionDir('dimensions/twilightforest/twilight_forest/region'), 'twilightforest:twilight_forest');
});

test('sample world: read, edit, save, re-read', async () => {
  const world = await World.open(new ZipSource(sampleZip()));
  assert.deepEqual(world.dimensionIds(), ['minecraft:overworld', 'minecraft:the_nether']);
  assert.equal(world.levelData.value.get('LevelName').value, 'Sample World');

  const chest = await world.blockAt('minecraft:overworld', 3, 71, -3);
  assert.equal(chest.state.name, 'minecraft:chest');
  assert.equal(chest.blockEntity.value.get('Items').value.length, 3);
  assert.equal((await world.blockAt('minecraft:overworld', 0, -64, 0)).state.name, 'minecraft:bedrock');
  assert.equal((await world.blockAt('minecraft:the_nether', 5, 0, 5)).state.name, 'minecraft:bedrock');
  assert.equal((await world.blockAt('minecraft:overworld', 900, 64, 900)).generated, false);

  // Replace the chest (removes its block entity), then undo
  const res = await world.setBlockAt('minecraft:overworld', 3, 71, -3, parseState('stone'));
  assert.equal(res.before.name, 'minecraft:chest');
  assert.ok(res.removedBlockEntity);
  assert.equal((await world.blockAt('minecraft:overworld', 3, 71, -3)).blockEntity, null);
  await world.undoEdit({ dim: 'minecraft:overworld', x: 3, y: 71, z: -3, before: res.before, removedBlockEntity: res.removedBlockEntity });
  assert.ok((await world.blockAt('minecraft:overworld', 3, 71, -3)).blockEntity);

  // Lots of distinct new blocks in one section forces the palette to grow
  for (let i = 0; i < 40; i++) await world.setBlockAt('minecraft:overworld', i % 16, 100, -1 - Math.floor(i / 16), { name: `test:block_${i}`, properties: {} });
  await world.setBlockAt('minecraft:overworld', -20, 300, -20, parseState('glass'));

  const files = await world.changedFiles();
  assert.equal(files.length, 2); // r.0.-1 and r.-1.-1
  for (const f of files) {
    const [, rx, rz] = /r\.(-?\d+)\.(-?\d+)\.mca$/.exec(f.path).map(Number);
    const reg = new RegionFile(f.data, rx, rz);
    for (let lz = 0; lz < 32; lz++) for (let lx = 0; lx < 32; lx++) if (reg.hasChunk(lx, lz)) await reg.readChunk(lx, lz);
  }
  const reg = new RegionFile(files.find((f) => f.rel === 'region/r.0.-1.mca').data, 0, -1);
  const info = chunkInfo((await reg.readChunk(0, 31)).root);
  assert.equal(getBlock(info, 7, 100, -1).state.name, 'test:block_7');
  assert.equal(getBlock(info, 3, 71, -3).state.name, 'minecraft:chest');
  assert.ok(findBlockEntity(info, 3, 71, -3));
  assert.equal(getBlock(info, 3, 70, -3).state.name, 'minecraft:grass_block');
  assert.equal(info.base.value.get('isLightOn').value, 0);
});

test('editing outside build height is refused', async () => {
  const world = await World.open(new ZipSource(sampleZip()));
  await assert.rejects(world.setBlockAt('minecraft:overworld', 0, 320, 0, parseState('stone')), /outside/);
  await assert.rejects(world.setBlockAt('minecraft:overworld', 0, -65, 0, parseState('stone')), /outside/);
});
