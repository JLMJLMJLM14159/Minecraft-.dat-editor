// Generates examples/sample_world.zip: a tiny 1.21.4-format world (8x8
// chunks of overworld around 0,0 with hills, a pond, trees and a chest, plus
// a small nether area) for trying the world editor out.
// Usage: node tools/make-sample-world.mjs

import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { gzipSync, deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { T, writeNBT } from '../js/nbt.js';
import { parseSNBT } from '../js/snbt.js';
import { pack } from '../js/world/chunk.js';
import { makeZip } from '../js/world/zip.js';

const DV = 4189;
const here = dirname(fileURLToPath(import.meta.url));
const S = (v) => ({ type: T.STRING, value: v });
const I = (v) => ({ type: T.INT, value: v });
const B = (v) => ({ type: T.BYTE, value: v });
const C = (obj) => ({ type: T.COMPOUND, value: new Map(Object.entries(obj)) });
const L = (type, arr) => ({ type: T.LIST, elemType: type, value: arr });

function stateTag(s) {
  const [name, props] = s.split('[');
  const m = { Name: S(name.includes(':') ? name : `minecraft:${name}`) };
  if (props) {
    m.Properties = C(Object.fromEntries(props.slice(0, -1).split(',').map((p) => p.split('=')).map(([k, v]) => [k, S(v)])));
  }
  return C(m);
}

/** Build a 1.18+ chunk from a function block(x, y, z) -> "name[props]". */
function buildChunk(cx, cz, minY, maxY, biome, block, blockEntities = []) {
  const sections = [];
  for (let sy = Math.floor(minY / 16); sy <= Math.floor(maxY / 16); sy++) {
    const palette = [];
    const index = new Map();
    const values = new Uint16Array(4096);
    for (let y = 0; y < 16; y++) for (let z = 0; z < 16; z++) for (let x = 0; x < 16; x++) {
      const s = block(cx * 16 + x, sy * 16 + y, cz * 16 + z);
      if (!index.has(s)) { index.set(s, palette.length); palette.push(s); }
      values[(y << 8) | (z << 4) | x] = index.get(s);
    }
    const bs = { palette: L(T.COMPOUND, palette.map(stateTag)) };
    if (palette.length > 1) {
      const bits = Math.max(4, 32 - Math.clz32(palette.length - 1));
      bs.data = { type: T.LONG_ARRAY, value: pack(values, bits, false) };
    }
    sections.push(C({ Y: B(sy), block_states: C(bs), biomes: C({ palette: L(T.STRING, [S(biome)]) }) }));
  }
  return C({
    DataVersion: I(DV), xPos: I(cx), zPos: I(cz), yPos: I(Math.floor(minY / 16)),
    Status: S('minecraft:full'), LastUpdate: { type: T.LONG, value: 1000n }, InhabitedTime: { type: T.LONG, value: 0n },
    isLightOn: B(0), sections: L(T.COMPOUND, sections), block_entities: L(T.COMPOUND, blockEntities),
    Heightmaps: C({}), structures: C({ starts: C({}), References: C({}) }),
    block_ticks: L(T.END, []), fluid_ticks: L(T.END, []), PostProcessing: L(T.END, []),
  });
}

/** Region file containing the given chunks. */
function buildRegion(chunks) {
  const payloads = chunks.map(({ cx, cz, root }) => {
    const data = deflateSync(writeNBT(root));
    const p = Buffer.alloc(5 + data.length);
    p.writeUInt32BE(data.length + 1, 0); p[4] = 2; data.copy(p, 5);
    return { i: (cx & 31) + (cz & 31) * 32, p };
  });
  let sector = 2;
  const header = Buffer.alloc(8192);
  const body = [];
  for (const { i, p } of payloads) {
    const n = Math.ceil(p.length / 4096);
    header.writeUInt32BE((sector << 8) | n, i * 4);
    header.writeUInt32BE(1700000000, 4096 + i * 4);
    const padded = Buffer.alloc(n * 4096); p.copy(padded);
    body.push(padded);
    sector += n;
  }
  return new Uint8Array(Buffer.concat([header, ...body]));
}

// ---- overworld terrain ----
const height = (x, z) => Math.round(66 + 4 * Math.sin(x / 9) + 3 * Math.cos(z / 7));
const pond = (x, z) => (x - 20) ** 2 + (z + 12) ** 2 < 40;
const trees = [[6, 6], [-14, 10], [28, 24], [-25, -20]];
const chestPos = [3, height(3, -3) + 1, -3];

function overworld(x, y, z) {
  const h = height(x, z);
  if (y === -64) return 'bedrock';
  if (y < 0) return 'deepslate';
  if (pond(x, z)) {
    if (y < 58) return 'stone';
    if (y < 60) return 'sand';
    if (y <= 63) return 'water[level=0]';
    return 'air';
  }
  if (y < h - 3) return (x * 31 + y * 17 + z * 7) % 97 === 0 ? 'diamond_ore' : 'stone';
  if (y < h) return 'dirt';
  if (y === h) return 'grass_block[snowy=false]';
  for (const [tx, tz] of trees) {
    const th = height(tx, tz);
    if (x === tx && z === tz && y > th && y <= th + 5) return 'oak_log[axis=y]';
    if (Math.abs(x - tx) <= 2 && Math.abs(z - tz) <= 2 && y >= th + 4 && y <= th + 6 && !(x === tx && z === tz && y <= th + 5)) {
      if (Math.abs(x - tx) === 2 && Math.abs(z - tz) === 2) continue;
      return 'oak_leaves[distance=1,persistent=true,waterlogged=false]';
    }
  }
  if (x === chestPos[0] && y === chestPos[1] && z === chestPos[2]) return 'chest[facing=north,type=single,waterlogged=false]';
  if (y === h + 1 && (x * 13 + z * 5) % 11 === 0) return 'short_grass';
  return 'air';
}

const chestEntity = parseSNBT(`{id: "minecraft:chest", x: ${chestPos[0]}, y: ${chestPos[1]}, z: ${chestPos[2]}, keepPacked: 0b,
  CustomName: '"Treasure"',
  Items: [{Slot: 0b, id: "minecraft:diamond", count: 12}, {Slot: 4b, id: "minecraft:golden_apple", count: 3},
          {Slot: 13b, id: "minecraft:iron_pickaxe", count: 1, components: {"minecraft:damage": 40}}]}`);

const files = [];
const ow = [];
for (let cx = -4; cx < 4; cx++) for (let cz = -4; cz < 4; cz++) {
  const bes = Math.floor(chestPos[0] / 16) === cx && Math.floor(chestPos[2] / 16) === cz ? [chestEntity] : [];
  ow.push({ cx, cz, root: buildChunk(cx, cz, -64, 319, 'minecraft:plains', overworld, bes) });
}
for (const [rx, rz] of [[-1, -1], [-1, 0], [0, -1], [0, 0]]) {
  const inRegion = ow.filter((c) => Math.floor(c.cx / 32) === rx && Math.floor(c.cz / 32) === rz);
  files.push({ path: `Sample World/region/r.${rx}.${rz}.mca`, data: buildRegion(inRegion) });
}

// ---- nether ----
const nether = (x, y, z) => {
  if (y === 0 || y === 127) return 'bedrock';
  if (y > 127) return 'air';
  const roof = 100 + Math.round(3 * Math.sin(x / 5));
  const floor = 30 + Math.round(5 * Math.cos(z / 6) + 3 * Math.sin(x / 4));
  if (y <= floor || y >= roof) return (x + y * 3 + z) % 53 === 0 ? 'nether_quartz_ore' : 'netherrack';
  if (y <= 31) return 'lava[level=0]';
  return 'air';
};
const ne = [];
for (let cx = 0; cx < 2; cx++) for (let cz = 0; cz < 2; cz++) ne.push({ cx, cz, root: buildChunk(cx, cz, 0, 255, 'minecraft:nether_wastes', nether) });
files.push({ path: 'Sample World/DIM-1/region/r.0.0.mca', data: buildRegion(ne) });

// ---- level.dat and a player ----
const level = parseSNBT(`{Data: {
  DataVersion: ${DV}, LevelName: "Sample World", version: 19133, initialized: 1b,
  Version: {Id: ${DV}, Name: "1.21.4", Series: "main", Snapshot: 0b},
  GameType: 0, Difficulty: 2b, hardcore: 0b, allowCommands: 1b,
  SpawnX: 0, SpawnY: ${height(0, 0) + 1}, SpawnZ: 0, SpawnAngle: 0.0f,
  Time: 24000L, DayTime: 6000L, LastPlayed: 1730000000000L,
  WorldGenSettings: {seed: 1234567890L, generate_features: 1b, bonus_chest: 0b, dimensions: {}}
}}`);
files.push({ path: 'Sample World/level.dat', data: new Uint8Array(gzipSync(writeNBT(level))) });

const player = parseSNBT(`{DataVersion: ${DV}, Dimension: "minecraft:overworld", Pos: [8.5d, ${height(8, 8) + 1}.0d, 8.5d],
  UUID: [I; 1, 2, 3, 4], Health: 20.0f, playerGameType: 0, Inventory: []}`);
files.push({ path: 'Sample World/playerdata/00000001-0000-0002-0000-000300000004.dat', data: new Uint8Array(gzipSync(writeNBT(player))) });

mkdirSync(join(here, '..', 'examples'), { recursive: true });
writeFileSync(join(here, '..', 'examples', 'sample_world.zip'), makeZip(files));
console.log(`Wrote examples/sample_world.zip (chest at ${chestPos.join(' ')})`);
