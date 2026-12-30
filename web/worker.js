// Fights hidden battles in the background. It rebuilds the page's game from its save and squads,
// then runs each battle number it is sent and returns what every unit did.
import wasmText from './game-wasm.js';

const { instance } = await WebAssembly.instantiate(Uint8Array.from(atob(wasmText), c => c.charCodeAt(0)), {});
const blood = instance.exports;
blood.__wasm_call_ctors?.();
const LEN = 9000, buf = blood.blood_alloc(LEN * 4, 16) >>> 0;
const floats = n => new Float32Array(blood.memory.buffer, buf, n);
let game = 0n, run = 0;

self.onmessage = ({ data }) => {
  if (data.save) {
    if (game) blood.bh_free(game);
    floats(data.save.length).set(data.save);
    game = blood.bh_load(data.seed, buf, data.save.length);
    for (const s of data.squads) blood.bh_place(game, s.kind, s.goal, s.x, s.z);
    run = data.run;
  }
  const n = blood.bh_trial(game, data.trial, buf, LEN);
  postMessage({ run, records: floats(n * 13).slice() });
};
postMessage({ ready: true });
