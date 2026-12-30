# Blood Horde

A 3D auto-battler for the browser. Spend a fixed budget placing squads on your half of the field,
give each a goal, start the round, and watch them fight a wave that gets harder every time. After
each round the units that did best at their goal breed, and their squad's price follows its strength. While you watch one battle, `docs/worker.js` runs up to
100 hidden ones with the same placement, so breeding has thousands of scored units to pick from.

The rules are written in [Blood](https://github.com/anomalyco/blood) and compiled to WebAssembly.
JavaScript and Three.js only draw the game and pass on clicks.

| File | What it holds |
|---|---|
| `units.blood` | Unit stats, and the price formula that works from them |
| `genes.blood` | Genes, goals, scoring and breeding |
| `game.blood` | Rounds, waves, placement, fighting, who wins |
| `web_api.blood` | The functions the page calls |
| `game_tests.blood` | Tests of the rules |
| `docs/` | The page, its background worker and the report graph. `game-wasm.js` is generated from the Blood files |

## Play it online

https://fractaldimension.github.io/blood-horde/

GitHub Pages serves it from `main`, so every merge updates it. The game lives in `docs/`. The
`index.html` at the top of the repository only forwards there, so the link works whether Pages is
set to publish the root folder or `/docs`.

## Play it locally

    python3 -m http.server -d docs 8000

Then open http://localhost:8000. Three.js and the fonts load from the internet.

## Change the rules

Needs Blood 0.0.28 and `wasm-ld`. After editing a `.blood` file:

    blood check && blood test && ./build.sh

## Waves and matchups

`wave_groups` (`game.blood`) picks each round's mix: a leading type that changes every round and one
to three others, each bunched in its own part of the field. `edge` (`units.blood`) says who beats whom:

| Unit | Hits twice as hard | Hits half as hard |
|---|---|---|
| Grunt | Hound, Berserker | Ogre, Warlord |
| Runner | Spitter, Hexer | Raider, Shieldback |
| Brute | Raider, Shieldback | Hound, Berserker |
| Archer | Ogre, Warlord | Shieldback, Hound |

Squads scatter loosely around their center and may overlap, as long as the centers are `SQUAD_GAP`
apart. `BUDGET`, `FIRST_WAVE` and `wave_damage` set the difficulty.

## Species

When a bloodline's average genes drift far enough from its species (`NEW_SPECIES_AT` in
`genes.blood`), the report offers to make it a species with its own name, color and card. The Blood
code keeps the genes; names and colors live in the page and are saved with them.

## Traits

Each unit has five genes. They change how it fights in `express` (`genes.blood`) and how it looks
in the vertex shader (`SHAPE` in `docs/game.js`).

| Trait | In a fight | On the body |
|---|---|---|
| Toughness | Health, but slower | Wider and bigger |
| Strength | Damage per hit, but slower swings | Thick arms, big weapon |
| Ferocity | Attacks per second | Spikes |
| Reach | Attack distance | Longer weapon |
| Agility | Speed | Lean, long legs, leaning forward |
