# Blood Horde

A 3D auto-battler for the browser. Spend a fixed budget placing squads on your half of the field,
start the round, and watch them fight a wave that gets harder every time.

The rules are written in [Blood](https://github.com/anomalyco/blood) and compiled to WebAssembly.
JavaScript and Three.js only draw the game and pass on clicks.

| File | What it holds |
|---|---|
| `units.blood` | Unit stats, and the price formula that works from them |
| `game.blood` | Rounds, waves, placement, fighting, who wins |
| `web_api.blood` | The functions the page calls |
| `game_tests.blood` | Tests of the rules |
| `web/` | The page. `game-wasm.js` is generated from the Blood files |

## Play it locally

    python3 -m http.server -d web 8000

Then open http://localhost:8000. Three.js and the fonts load from the internet.

## Change the rules

Needs Blood 0.0.28 and `wasm-ld`. After editing a `.blood` file:

    blood check && blood test && ./build.sh
