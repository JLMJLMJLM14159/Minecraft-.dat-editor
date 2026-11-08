// Generates examples/sample_player.dat – a realistic 1.21.4 player file with
// some fake mod and plugin data, for trying the editor out.
// Usage: node tools/make-sample.mjs

import { writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parseSNBT } from '../js/snbt.js';
import { writeNBT } from '../js/nbt.js';

const snbt = `{
  DataVersion: 4189,
  UUID: [I; -1352291537, 1312377839, -1667789432, -2031066375],
  Health: 17.5f, AbsorptionAmount: 0.0f, Air: 300s, Fire: -20s, FallDistance: 0.0f,
  foodLevel: 18, foodSaturationLevel: 2.4f, foodExhaustionLevel: 1.3f, foodTickTimer: 0,
  OnGround: 1b, Invulnerable: 0b, FallFlying: 0b, seenCredits: 1b, Score: 1234,
  playerGameType: 0, previousPlayerGameType: -1,
  XpLevel: 31, XpP: 0.42f, XpTotal: 1734, XpSeed: 912874123, SelectedItemSlot: 0,
  Dimension: "minecraft:overworld",
  Pos: [128.5d, 64.0d, -301.25d], Rotation: [92.4f, 12.0f], Motion: [0.0d, -0.0784d, 0.0d],
  SpawnX: 120, SpawnY: 70, SpawnZ: -290, SpawnAngle: 0.0f, SpawnDimension: "minecraft:overworld", SpawnForced: 0b,
  LastDeathLocation: {dimension: "minecraft:the_nether", pos: [I; 40, 31, -12]},
  abilities: {flying: 0b, flySpeed: 0.05f, instabuild: 0b, invulnerable: 0b, mayBuild: 1b, mayfly: 0b, walkSpeed: 0.1f},
  Inventory: [
    {Slot: 0b, id: "minecraft:netherite_sword", count: 1, components: {
      "minecraft:enchantments": {levels: {"minecraft:sharpness": 5, "minecraft:looting": 3, "minecraft:mending": 1}},
      "minecraft:damage": 112,
      "minecraft:custom_name": '"Old Faithful"'}},
    {Slot: 1b, id: "minecraft:bow", count: 1},
    {Slot: 2b, id: "minecraft:cooked_beef", count: 37},
    {Slot: 3b, id: "minecraft:torch", count: 64},
    {Slot: 8b, id: "minecraft:ender_pearl", count: 12},
    {Slot: 9b, id: "minecraft:arrow", count: 64},
    {Slot: 12b, id: "create:wrench", count: 1},
    {Slot: 13b, id: "sophisticatedbackpacks:backpack", count: 1, components: {
      "sophisticatedcore:storage_uuid": [I; 1, 2, 3, 4]}},
    {Slot: 20b, id: "minecraft:diamond", count: 23},
    {Slot: 35b, id: "minecraft:oak_log", count: 48},
    {Slot: 100b, id: "minecraft:diamond_boots", count: 1},
    {Slot: 101b, id: "minecraft:diamond_leggings", count: 1},
    {Slot: 102b, id: "minecraft:elytra", count: 1, components: {"minecraft:damage": 30}},
    {Slot: 103b, id: "minecraft:turtle_helmet", count: 1},
    {Slot: -106b, id: "minecraft:totem_of_undying", count: 1}
  ],
  EnderItems: [
    {Slot: 0b, id: "minecraft:shulker_box", count: 1},
    {Slot: 4b, id: "minecraft:enchanted_golden_apple", count: 3}
  ],
  active_effects: [
    {id: "minecraft:night_vision", amplifier: 0b, duration: 3600, ambient: 0b, show_particles: 1b, show_icon: 1b},
    {id: "minecraft:speed", amplifier: 1b, duration: -1, ambient: 0b, show_particles: 0b, show_icon: 1b}
  ],
  attributes: [
    {id: "minecraft:max_health", base: 20.0d},
    {id: "minecraft:movement_speed", base: 0.1d},
    {id: "irons_spellbooks:max_mana", base: 100.0d, modifiers: [{id: "irons_spellbooks:ring_bonus", amount: 25.0d, operation: "add_value"}]}
  ],
  recipeBook: {recipes: ["minecraft:crafting_table", "minecraft:torch", "minecraft:chest"], toBeDisplayed: [],
    isFilteringCraftable: 0b, isGuiOpen: 0b, isFurnaceFilteringCraftable: 0b, isFurnaceGuiOpen: 0b,
    isBlastingFurnaceFilteringCraftable: 0b, isBlastingFurnaceGuiOpen: 0b, isSmokerFilteringCraftable: 0b, isSmokerGuiOpen: 0b},
  warden_spawn_tracker: {cooldown_ticks: 0, ticks_since_last_warning: 8400, warning_level: 0},

  ForgeCaps: {
    "curios:inventory": {Curios: [{Identifier: "ring", StacksHandler: {Cosmetics: {Items: [], Size: 2}, Stacks: {Items: [{Slot: 0, id: "irons_spellbooks:mana_ring", count: 1}], Size: 2}, Renders: [{Slot: 0, Render: 1b}]}}]},
    "ars_nouveau:mana": {current: 87.5d, max: 150, glyph: 4, book_tier: 2},
    "somemod:player_stats": {kills: 152, blocksMined: 98213L, title: "Miner"}
  },
  ForgeData: {PlayerPersisted: {WaystonesData: {Waystones: ["waystone_a1", "waystone_b2"]}}},
  cardinal_components: {
    "origins:origin": {OriginLayers: [{Layer: "origins:origin", Origin: "origins:elytrian"}], SelectingOrigin: 0b, HadOriginBefore: 1b},
    "pehkui:scale_data_types": {"pehkui:base": {scale: 1.0f}}
  },
  BukkitValues: {"essentials:afk": 0b, "myplugin:coins": 2500},
  bukkit: {firstPlayed: 1704067200000L, lastPlayed: 1730000000000L, lastKnownName: "Steve", newExp: 0, newLevel: 0, newTotalExp: 0, keepLevel: 0b, expToDrop: 0},
  "mysterymod_level": 7
}`;

const here = dirname(fileURLToPath(import.meta.url));
const root = parseSNBT(snbt);
const out = join(here, '..', 'examples');
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'sample_player.dat'), gzipSync(writeNBT(root)));
console.log('Wrote examples/sample_player.dat');
