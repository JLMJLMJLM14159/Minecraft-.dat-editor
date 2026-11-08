// "Profiles" describe what the data in a player file means, so the editor can
// show friendly labels and controls instead of raw tags.
//
// The vanilla game is just the built-in profile. Mods are handled the same
// way: a profile claims some keys/paths and (optionally) describes fields.
// Anything no profile claims is still shown and editable in the raw tree,
// so the editor never hides or drops data it doesn't understand.
//
// Profile format (also accepted as JSON via "Import profile" in the UI):
// {
//   "id": "curios",                       // unique
//   "name": "Curios API",
//   "description": "Extra accessory slots",
//   "url": "https://...",                 // optional
//   "claims": [                           // which data this profile explains
//     { "path": ["ForgeCaps", "curios:inventory"], "label": "Curios slots",
//       "description": "..." },
//     { "namespace": "curios" }           // any key named "curios:..." anywhere we scan
//   ],
//   "sections": [                         // optional friendly editors
//     { "title": "Curios", "fields": [
//         { "path": ["ForgeCaps", "curios:inventory", "SomeValue"], "label": "Some value",
//           "hint": "shown under the input", "min": 0, "max": 10,
//           "options": { "0": "Off", "1": "On" },   // render as dropdown
//           "bool": true,                             // render a 0/1 byte as checkbox
//           "vector": ["X", "Y", "Z"],                // list / int array as N inputs
//           "timestamp": true                         // long millis -> date
//         } ] } ]
// }

export const GAME_MODES = { 0: 'Survival', 1: 'Creative', 2: 'Adventure', 3: 'Spectator' };

// Every top-level key the vanilla game is known to write in a player file
// (across versions). Keys not in this set are listed on the "Mods & extra" tab.
export const VANILLA_KEYS = new Set([
  'AbsorptionAmount', 'Air', 'Attributes', 'attributes', 'Brain', 'DataVersion', 'DeathTime',
  'Dimension', 'EnderItems', 'FallDistance', 'fall_distance', 'FallFlying', 'Fire',
  'foodExhaustionLevel', 'foodLevel', 'foodSaturationLevel', 'foodTickTimer', 'Health',
  'HurtByTimestamp', 'HurtTime', 'Invulnerable', 'Inventory', 'LastDeathLocation', 'Motion',
  'OnGround', 'PortalCooldown', 'Pos', 'Rotation', 'Score', 'SelectedItemSlot', 'SelectedItem',
  'SleepTimer', 'SleepingX', 'SleepingY', 'SleepingZ', 'sleeping_pos',
  'SpawnX', 'SpawnY', 'SpawnZ', 'SpawnAngle', 'SpawnDimension', 'SpawnForced', 'respawn',
  'UUID', 'UUIDMost', 'UUIDLeast', 'XpLevel', 'XpP', 'XpSeed', 'XpTotal', 'abilities',
  'active_effects', 'ActiveEffects', 'enteredNetherPosition', 'playerGameType',
  'previousPlayerGameType', 'recipeBook', 'RootVehicle', 'seenCredits', 'ShoulderEntityLeft',
  'ShoulderEntityRight', 'warden_spawn_tracker', 'current_explosion_impact_pos',
  'ignore_fall_damage_from_current_explosion', 'current_impulse_context_reset_grace_time',
  'spawn_extra_particles_on_fall', 'equipment', 'ender_pearls', 'Tags', 'CustomName',
  'CustomNameVisible', 'Silent', 'NoGravity', 'Glowing', 'TicksFrozen', 'HasVisualFire',
  'Passengers', 'Leash', 'leash', 'HandItems', 'ArmorItems', 'HandDropChances',
  'ArmorDropChances', 'CanPickUpLoot', 'PersistenceRequired', 'LeftHanded', 'DeathLootTable',
  'Team', 'data', 'drop_chances', 'body_armor_item', 'body_armor_drop_chance',
]);

// Well-known "bucket" compounds where mod loaders / server software store
// per-mod data. Each child of these is listed separately on the mods tab.
export const MOD_CONTAINERS = {
  ForgeCaps: 'Forge capabilities (one entry per mod capability)',
  ForgeData: 'Forge persistent data (mods put arbitrary tags here)',
  'neoforge:attachments': 'NeoForge data attachments',
  NeoForgeData: 'NeoForge persistent data',
  cardinal_components: 'Cardinal Components API (Fabric/Quilt mods)',
  'fabric:attachments': 'Fabric data attachments API',
  BukkitValues: 'Bukkit/Spigot/Paper plugin data (PersistentDataContainer)',
};

const vanilla = {
  id: 'vanilla',
  name: 'Minecraft (vanilla)',
  builtin: true,
  sections: [
    {
      title: 'Status',
      fields: [
        { path: ['Health'], label: 'Health', hint: '20 = 10 hearts', min: 0 },
        { path: ['AbsorptionAmount'], label: 'Absorption (golden hearts)', min: 0 },
        { path: ['foodLevel'], label: 'Food level', hint: '0–20', min: 0, max: 20 },
        { path: ['foodSaturationLevel'], label: 'Saturation', hint: 'cannot usefully exceed food level', min: 0, max: 20 },
        { path: ['foodExhaustionLevel'], label: 'Exhaustion', hint: '0–4, hunger drops at 4', min: 0 },
        { path: ['Air'], label: 'Air', hint: '300 = full breath', max: 300 },
        { path: ['Fire'], label: 'Fire ticks', hint: '-20 = not burning' },
        { path: ['FallDistance'], label: 'Fall distance' },
        { path: ['fall_distance'], label: 'Fall distance' },
        { path: ['Invulnerable'], label: 'Invulnerable', bool: true },
        { path: ['OnGround'], label: 'On ground', bool: true },
        { path: ['FallFlying'], label: 'Gliding with elytra', bool: true },
        { path: ['seenCredits'], label: 'Has seen end credits', bool: true },
        { path: ['Score'], label: 'Score (shown on death screen)' },
      ],
    },
    {
      title: 'Game mode & experience',
      fields: [
        { path: ['playerGameType'], label: 'Game mode', options: GAME_MODES },
        { path: ['previousPlayerGameType'], label: 'Previous game mode', options: { '-1': 'None', ...GAME_MODES } },
        { path: ['XpLevel'], label: 'XP level', min: 0 },
        { path: ['XpP'], label: 'Progress to next level', hint: '0.0 – 1.0', min: 0, max: 1 },
        { path: ['XpTotal'], label: 'Total XP (score)', min: 0 },
        { path: ['XpSeed'], label: 'Enchanting seed' },
        { path: ['SelectedItemSlot'], label: 'Selected hotbar slot', hint: '0–8', min: 0, max: 8 },
      ],
    },
    {
      title: 'Location',
      fields: [
        { path: ['Dimension'], label: 'Dimension', hint: 'e.g. minecraft:overworld, minecraft:the_nether, minecraft:the_end' },
        { path: ['Pos'], label: 'Position', vector: ['X', 'Y', 'Z'] },
        { path: ['Rotation'], label: 'Rotation', vector: ['Yaw', 'Pitch'] },
        { path: ['Motion'], label: 'Motion', vector: ['dX', 'dY', 'dZ'] },
        // pre-1.21.5 spawn point
        { path: ['SpawnX'], label: 'Spawn X' },
        { path: ['SpawnY'], label: 'Spawn Y' },
        { path: ['SpawnZ'], label: 'Spawn Z' },
        { path: ['SpawnDimension'], label: 'Spawn dimension' },
        { path: ['SpawnForced'], label: 'Spawn forced', bool: true },
        // 1.21.5+ spawn point
        { path: ['respawn', 'pos'], label: 'Spawn position', vector: ['X', 'Y', 'Z'] },
        { path: ['respawn', 'dimension'], label: 'Spawn dimension' },
        { path: ['respawn', 'angle'], label: 'Spawn angle' },
        { path: ['respawn', 'forced'], label: 'Spawn forced', bool: true },
        { path: ['LastDeathLocation', 'dimension'], label: 'Last death dimension' },
        { path: ['LastDeathLocation', 'pos'], label: 'Last death position', vector: ['X', 'Y', 'Z'] },
      ],
    },
    {
      title: 'Abilities',
      fields: [
        { path: ['abilities', 'mayfly'], label: 'Allowed to fly', bool: true },
        { path: ['abilities', 'flying'], label: 'Currently flying', bool: true },
        { path: ['abilities', 'invulnerable'], label: 'Invulnerable (creative-style)', bool: true },
        { path: ['abilities', 'instabuild'], label: 'Instant build (creative)', bool: true },
        { path: ['abilities', 'mayBuild'], label: 'May build', bool: true },
        { path: ['abilities', 'flySpeed'], label: 'Fly speed', hint: 'default 0.05' },
        { path: ['abilities', 'walkSpeed'], label: 'Walk speed', hint: 'default 0.1' },
      ],
    },
  ],
};

// Built-in descriptions for mod loaders, server software and some popular
// mods. These only add labels – they don't need to know the data's layout.
const builtinMods = [
  {
    id: 'forge', name: 'Forge', builtin: true,
    claims: [
      { path: ['ForgeCaps'], label: 'Forge capabilities' },
      { path: ['ForgeData'], label: 'Forge persistent data' },
      { path: ['ForgeData', 'PlayerPersisted'], label: 'Data kept across death' },
      { namespace: 'forge' },
    ],
  },
  {
    id: 'neoforge', name: 'NeoForge', builtin: true,
    claims: [
      { path: ['neoforge:attachments'], label: 'NeoForge data attachments' },
      { path: ['NeoForgeData'], label: 'NeoForge persistent data' },
      { namespace: 'neoforge' },
    ],
  },
  {
    id: 'fabric', name: 'Fabric / Quilt', builtin: true,
    claims: [
      { path: ['cardinal_components'], label: 'Cardinal Components data' },
      { path: ['fabric:attachments'], label: 'Fabric data attachments' },
      { namespace: 'fabric' },
    ],
  },
  {
    id: 'bukkit', name: 'Bukkit / Spigot / Paper', builtin: true,
    claims: [
      { path: ['BukkitValues'], label: 'Plugin data (PersistentDataContainer)' },
      { path: ['bukkit'], label: 'Bukkit player info' },
      { path: ['Paper'], label: 'Paper extra data' },
      { path: ['Paper.Origin'], label: 'Paper: origin position' },
      { path: ['Paper.OriginWorld'], label: 'Paper: origin world' },
      { path: ['Paper.SpawnReason'], label: 'Paper: spawn reason' },
      { path: ['Spigot.ticksLived'], label: 'Spigot: ticks lived' },
      { path: ['WorldUUIDMost'], label: 'Bukkit: world UUID (most)' },
      { path: ['WorldUUIDLeast'], label: 'Bukkit: world UUID (least)' },
      { path: ['bukkit.updateLevel'], label: 'Bukkit: update level' },
      { namespace: 'bukkit' },
    ],
    sections: [
      {
        title: 'Bukkit player info',
        fields: [
          { path: ['bukkit', 'lastKnownName'], label: 'Last known name' },
          { path: ['bukkit', 'firstPlayed'], label: 'First played', timestamp: true },
          { path: ['bukkit', 'lastPlayed'], label: 'Last played', timestamp: true },
          { path: ['Paper', 'LastLogin'], label: 'Last login', timestamp: true },
          { path: ['Paper', 'LastSeen'], label: 'Last seen', timestamp: true },
        ],
      },
    ],
  },
  { id: 'curios', name: 'Curios API', builtin: true, claims: [{ namespace: 'curios', label: 'Curios accessory slots' }] },
  { id: 'trinkets', name: 'Trinkets', builtin: true, claims: [{ namespace: 'trinkets', label: 'Trinkets accessory slots' }] },
  { id: 'origins', name: 'Origins', builtin: true, claims: [{ namespace: 'origins', label: 'Chosen origin' }, { namespace: 'apoli', label: 'Origin powers (Apoli)' }] },
  { id: 'ftbquests', name: 'FTB mods', builtin: true, claims: [{ namespace: 'ftbquests' }, { namespace: 'ftbteams' }, { namespace: 'ftbchunks' }, { namespace: 'ftbessentials' }] },
  { id: 'pehkui', name: 'Pehkui', builtin: true, claims: [{ namespace: 'pehkui', label: 'Player scale' }] },
  { id: 'waystones', name: 'Waystones', builtin: true, claims: [{ namespace: 'waystones', label: 'Activated waystones' }, { path: ['ForgeData', 'PlayerPersisted', 'WaystonesData'], label: 'Activated waystones' }] },
  { id: 'botania', name: 'Botania', builtin: true, claims: [{ namespace: 'botania' }] },
  { id: 'create', name: 'Create', builtin: true, claims: [{ namespace: 'create' }] },
  { id: 'ae2', name: 'Applied Energistics 2', builtin: true, claims: [{ namespace: 'ae2' }] },
  { id: 'mekanism', name: 'Mekanism', builtin: true, claims: [{ namespace: 'mekanism' }] },
  { id: 'twilightforest', name: 'Twilight Forest', builtin: true, claims: [{ namespace: 'twilightforest' }] },
  { id: 'tconstruct', name: "Tinkers' Construct", builtin: true, claims: [{ namespace: 'tconstruct' }] },
  { id: 'ars_nouveau', name: 'Ars Nouveau', builtin: true, claims: [{ namespace: 'ars_nouveau', label: 'Mana & spells' }] },
  { id: 'irons_spellbooks', name: "Iron's Spells 'n Spellbooks", builtin: true, claims: [{ namespace: 'irons_spellbooks', label: 'Mana & spells' }] },
  { id: 'sophisticatedbackpacks', name: 'Sophisticated Backpacks', builtin: true, claims: [{ namespace: 'sophisticatedbackpacks' }] },
  { id: 'journeymap', name: 'JourneyMap', builtin: true, claims: [{ namespace: 'journeymap' }] },
  { id: 'xaero', name: "Xaero's maps", builtin: true, claims: [{ namespace: 'xaerominimap' }, { namespace: 'xaeroworldmap' }] },
];

export const BUILTIN_PROFILES = [vanilla, ...builtinMods];

const STORAGE_KEY = 'datEditor.userProfiles';

export function loadUserProfiles() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export function saveUserProfiles(list) {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(list)); } catch { /* storage unavailable */ }
}

/** Validate a user-supplied profile object; throws with a readable message. */
export function validateProfile(p) {
  if (!p || typeof p !== 'object') throw new Error('Profile must be a JSON object');
  if (typeof p.id !== 'string' || !p.id) throw new Error('Profile needs an "id" string');
  if (typeof p.name !== 'string' || !p.name) throw new Error('Profile needs a "name" string');
  for (const c of p.claims ?? []) {
    if (!Array.isArray(c.path) && typeof c.namespace !== 'string') {
      throw new Error('Each claim needs a "path" array or a "namespace" string');
    }
  }
  for (const s of p.sections ?? []) {
    if (!Array.isArray(s.fields)) throw new Error(`Section "${s.title}" needs a "fields" array`);
    for (const f of s.fields) if (!Array.isArray(f.path)) throw new Error('Each field needs a "path" array');
  }
  return { ...p, builtin: false };
}

/** Find which profile explains a given path (exact path claim wins over namespace claim). */
export function findClaim(profiles, path) {
  const key = String(path[path.length - 1]);
  const ns = key.includes(':') ? key.split(':')[0] : null;
  for (const p of profiles) {
    for (const c of p.claims ?? []) {
      if (c.path && c.path.length === path.length && c.path.every((k, i) => String(k) === String(path[i]))) {
        return { profile: p, claim: c };
      }
    }
  }
  if (ns) {
    for (const p of profiles) {
      for (const c of p.claims ?? []) if (c.namespace === ns) return { profile: p, claim: c };
    }
  }
  return null;
}

// Approximate Java Edition version for a DataVersion number.
const DATA_VERSIONS = [
  [1139, '1.12'], [1343, '1.12.2'], [1519, '1.13'], [1631, '1.13.2'], [1952, '1.14'],
  [1976, '1.14.4'], [2225, '1.15'], [2230, '1.15.2'], [2566, '1.16'], [2586, '1.16.5'],
  [2724, '1.17'], [2730, '1.17.1'], [2860, '1.18'], [2975, '1.18.2'], [3105, '1.19'],
  [3120, '1.19.2'], [3218, '1.19.3'], [3337, '1.19.4'], [3463, '1.20'], [3465, '1.20.1'],
  [3578, '1.20.2'], [3698, '1.20.3'], [3700, '1.20.4'], [3837, '1.20.5'], [3839, '1.20.6'],
  [3953, '1.21'], [3955, '1.21.1'], [4080, '1.21.2'], [4082, '1.21.3'], [4189, '1.21.4'],
  [4325, '1.21.5'], [4435, '1.21.6'], [4438, '1.21.7'], [4440, '1.21.8'],
];

export function versionForDataVersion(dv) {
  if (dv == null) return 'unknown (pre-1.9 or not set)';
  let best = null;
  for (const [v, name] of DATA_VERSIONS) {
    if (v === dv) return name;
    if (v < dv) best = name;
  }
  if (!best) return 'older than 1.12';
  const last = DATA_VERSIONS[DATA_VERSIONS.length - 1];
  return dv > last[0] ? `newer than ${last[1]}` : `about ${best}`;
}

// DataVersion thresholds for format changes
export const DV = {
  ITEM_COMPONENTS: 3837, // 1.20.5: Count/tag -> count/components
  EQUIPMENT_COMPOUND: 4325, // 1.21.5: armour/offhand moved to "equipment"
};
