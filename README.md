# Minecraft .dat Player & World Editor

Two browser-based tools for Minecraft **Java Edition**:

- **Player editor:** view and edit player files (`world/playerdata/<uuid>.dat`, and `level.dat`).
- **World editor:** open a world, pick a dimension, type in any coordinates, and see or change the block there.

Neither needs installing or has dependencies, and nothing is uploaded: files are read and written entirely in your browser.

## Using it

Download the project (green "Code" button → "Download ZIP" on GitHub, or `git clone`) and
double-click one of these files in the main folder:

- **`index.html`** – player editor
- **`world.html`** – world editor

That's it, no install or build needed. Each is a single self-contained file, so you can also copy
one anywhere on its own.

To try them out, open `examples/sample_player.dat` or `examples/sample_world.zip`.

## World editor

1. **Open a world:** choose the world folder (the one with `level.dat` and `region/`), drop it
   onto the page, or open a `.zip` of it. Only the region files around where you're looking are
   read, so large worlds open quickly.
2. **Pick a dimension and coordinates.** Use the X/Y/Z from the F3 screen. You can also paste
   `x y z` into a box, jump to the world spawn or a player's position, or click on the map.
3. **See the block:** its id and block-state properties (`facing`, `half`…), the biome, and any
   block entity data (chest contents, sign text, spawner settings), which you can edit.
4. **Change it** using `/setblock` syntax, e.g. `minecraft:oak_stairs[facing=east,half=bottom]`.
   Modded blocks work too. Every change is listed, and you can undo them.
5. **Save:**
   - **Chrome/Edge, opened as a folder:** "Save to world folder" writes the changed region files in
     place, keeping each original as `r.X.Z.mca.bak`.
   - **Any browser:** "Download changes (.zip)" gives you just the changed region files. Extract the
     zip into the world folder, replacing the old files.

The map shows 48×48 blocks around the selection, either top-down (it looks through the
Nether's roof) or as a horizontal slice at any Y level. Click any square to select that block.

**Close the world or stop the server before saving**, or the game will overwrite your edits.

Supported: worlds from 1.13 to the current version, in any dimension (Overworld, Nether, End, and
datapack/modded dimensions under `dimensions/`). Pre-1.13 chunks can't be read because they use
numeric block ids; open the world once in a newer version to upgrade them. Chunks saved with the
optional LZ4 compression (`region-file-compression=lz4`) can't be read yet.

What happens when a block changes:
- If the old block had block entity data (a chest's items, for example), that data is removed. Undo restores it.
- The chunk is flagged so the game recalculates its lighting when it loads (`isLightOn = 0`).
- Heightmaps aren't recalculated. The game corrects them as blocks change nearby, but until then
  rain and mob spawning can act as if the old block were still there.
- Block ids aren't checked against a list, because mods add their own blocks. A misspelled id
  usually turns into air when the game loads the chunk.

The block reader and writer were tested against real region files from Minecraft 1.13.2, 1.14.4,
1.16, 1.17.1, 1.18.2, 1.19.4, 1.20.6 and 1.21.1 (from the prismarine-provider-anvil test fixtures).
Every block section re-encoded byte-for-byte, and edits changed only the blocks that were edited.
They haven't yet been tested by loading an edited world in the game itself.

## Player editor

**Before you edit:** close the world, or make sure the player is offline on the
server, or the game will overwrite your changes. Keep a backup of the original file.

## What it shows

| Tab | Contents |
| --- | --- |
| Overview | UUID, game version (from `DataVersion`), health, hunger, air, XP, game mode, position, rotation, spawn point, last death location, abilities (fly, speeds, instabuild…) |
| Inventory | Inventory, armour, offhand and ender chest as slot grids. Click a slot to edit its id or count, or every bit of item data (enchantments, names, components, mod NBT). You can add, remove and edit items as SNBT. |
| Effects & attributes | Active potion effects (add, remove, edit) and attribute base values |
| Mods & extra data | Everything that isn't vanilla, grouped by mod (see below) |
| Raw NBT | The whole file as an editable tree, with search, SNBT editing and SNBT export |

It handles both the old (pre-1.20.5 `Count`/`tag`, `ActiveEffects`, `Attributes`) and the
new (1.20.5+ `count`/`components`, `active_effects`, 1.21.5+ `equipment` and `respawn`)
formats. It works out which one a file uses and writes new items in the same format.
Files can be gzip, zlib or uncompressed, and they are saved back with the same compression.

## How mods are handled

Mods and server plugins add their own data to player files. This editor deals with that in layers:

1. **Nothing is ever lost.** The NBT reader keeps every tag exactly as it was read,
   including its type and key order. Loading and then saving an unedited file gives
   byte-identical NBT. This is covered by the tests.
2. **Everything is editable.** Any tag, however obscure, can be edited in the tree view
   or as SNBT text. Types are kept (a `Byte` stays a `Byte`), which matters because
   mods often crash or reset data when a type changes.
3. **Unknown data is found and grouped.** The *Mods & extra data* tab lists:
   - top-level keys that vanilla Minecraft doesn't write
   - each entry inside the usual mod-loader "buckets": `ForgeCaps`, `ForgeData`,
     `neoforge:attachments`, `cardinal_components` (Fabric/Quilt), `fabric:attachments`
     and `BukkitValues` (Spigot/Paper plugins)

   Entries are grouped by namespace (the `modid` in `modid:thing`).
4. **Profiles add friendly labels and inputs.** A *profile* is a small JSON file that
   describes a mod's data: labels, hints, min/max, dropdowns, checkboxes, timestamps.
   The vanilla tabs are built from the same profile format. Profiles are included for
   Forge, NeoForge, Fabric, Bukkit/Paper and the namespaces of about 20 popular mods.
   - **Import** a profile on the Mods tab. It is remembered in your browser.
   - **Generate template from this file** builds a starting profile from whatever unknown
     data is in the loaded file. You then rename the labels and import it.
   - See [`profiles/example-somemod.json`](profiles/example-somemod.json), and the format
     documentation at the top of [`js/profiles.js`](js/profiles.js).

Possible next steps for mod support:
- a shared `profiles/` folder that people contribute to through pull requests, one JSON file per mod
- item textures and display names read from a mod's `.jar` (from `assets/<modid>/lang/en_us.json` and its textures)
- a check against a mod's own data definitions where a mod publishes them (some do, for KubeJS or datapacks)

## Development

```
npm run serve     # then open http://localhost:8000/src/ to work on the source pages
npm test          # unit tests (Node 18+)
npm run sample    # regenerate examples/sample_player.dat and examples/sample_world.zip
npm run build     # rebuild index.html and world.html from src/, js/ and css/
```

The `index.html` and `world.html` in the main folder are **generated**. Edit `src/`, `js/` and
`css/` instead, then run `npm run build`. The pages in `src/` load separate JavaScript modules,
which browsers block on `file://`, so they only work through `npm run serve`.

| File | Purpose |
| --- | --- |
| `src/index.html`, `src/world.html` | Source pages |
| `js/nbt.js` | Binary NBT reader/writer (all 13 tag types, modified UTF-8, BigInt longs) |
| `js/snbt.js` | SNBT (`/data`-style text) printer and parser |
| `js/compression.js` | gzip/zlib detection and (de)compression via the Compression Streams API |
| `js/profiles.js` | Vanilla and mod profiles, DataVersion to game version table |
| `js/ui.js` | DOM helpers, value editors, lazy tree editor |
| `js/app.js` | Player editor: tabs, inventory, effects, mod scanner, saving |
| `js/world/zip.js` | Lazy zip reader (incl. ZIP64) and a small zip writer |
| `js/world/region.js` | Anvil `.mca` region files: chunk lookup and rewriting |
| `js/world/chunk.js` | Block states, palettes and bit packing (1.13–1.17 and 1.18+ layouts), biomes, block entities |
| `js/world/world.js` | World model: folder/zip sources, dimensions, lazy region cache, saving |
| `js/world-app.js` | World editor UI: coordinates, block view and editing, map, change list |

Not supported: Bedrock Edition, which stores players and worlds in a LevelDB database rather than `.dat`/`.mca` files.
