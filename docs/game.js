// Draws the game and passes clicks to it. Every rule (prices, placement, fighting, who wins)
// lives in the Blood code compiled into game-wasm.js.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { samples, showChart } from './chart.js';
import wasmText from './game-wasm.js';

const $ = id => document.getElementById(id);
const PLACING = 0, FIGHTING = 1, WON = 2, LOST = 3;
const HALF_WIDTH = 30, DEPTH = 36, STEP = 1 / 60;
const FIELDS = 9, MAX_UNITS = 700;
const KINDS = [
  { name: 'Grunt', color: 0x2f7fd0 },
  { name: 'Runner', color: 0x19b5a5 },
  { name: 'Brute', color: 0x5a4fcf },
  { name: 'Archer', color: 0x8fd14f },
  { name: 'Raider', color: 0xc0202f },
  { name: 'Spitter', color: 0xe0662a },
  { name: 'Hound', color: 0x8a4a2a },
  { name: 'Ogre', color: 0x6b0f2b },
  { name: 'Shieldback', color: 0x8c3b52 },
  { name: 'Berserker', color: 0xff3b2f },
  { name: 'Hexer', color: 0xc23a8c },
  { name: 'Warlord', color: 0x3a0a14 },
];
const PLAYER_TYPES = 4;
const hex = c => `#${c.toString(16).padStart(6, '0')}`;
const esc = t => String(t).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
// What the player can buy: the four plain types, then the species they named. The Blood code
// keeps the genes; the names and colours live here and are saved beside them.
const plainRoster = () => KINDS.slice(0, PLAYER_TYPES).map((k, body) => ({ name: `${k.name}s`, color: k.color, body }));
let roster = plainRoster();
const COLORS = [0xf2c230, 0xf4f0e8, 0xff7ac8, 0xa75cff, 0x2f3342, 0x5fe0ff, 0xc8f04a, 0x1b3f8f];
// Suggested names, by the trait that changed most.
const NAMES = [
  ['Bulwarks', 'Ironhides', 'Boulders'],
  ['Crushers', 'Maulers', 'Breakers'],
  ['Rippers', 'Frenzies', 'Thornbacks'],
  ['Lancers', 'Longarms', 'Farstrikers'],
  ['Striders', 'Swiftlegs', 'Windrunners'],
];
const GOALS = ['Hit harder', 'Go faster', 'Last longer', 'All-round'];
const GOAL_VERBS = ['hit harder', 'go faster', 'last longer', 'be good all round'];
// The five genes, in the order the Blood code writes them.
const TRAITS = [
  ['Toughness', 'More health and a bulkier body, but slower'],
  ['Strength', 'Harder hits, thick arms and a big weapon, but slower swings'],
  ['Ferocity', 'More attacks per second, shown by spikes'],
  ['Reach', 'Hits from further away with a longer weapon'],
  ['Agility', 'Moves faster on longer legs with a leaner body'],
];
const REASONS = {
  [-3]: 'Place squads on your half of the field.',
  [-4]: 'Squads can overlap, but not right on top of each other. Move a little to the side.',
  [-5]: 'Not enough coins for that squad.',
};

// ---- The Blood module ----
const bytes = Uint8Array.from(atob(wasmText), c => c.charCodeAt(0));
const { instance } = await WebAssembly.instantiate(bytes, {});
const blood = instance.exports;
blood.__wasm_call_ctors?.();
const bufLen = 9000;
const buf = blood.blood_alloc(bufLen * 4, 16) >>> 0;
// Memory can grow and move, so make a fresh view for every read.
const floats = n => new Float32Array(blood.memory.buffer, buf, n);

const newSeed = () => BigInt(Math.floor(Math.random() * 2 ** 31));
const SAVE_KEY = 'blood-horde-save';
function save() {
  const n = blood.bh_save(game, buf, bufLen);
  const named = roster.slice(PLAYER_TYPES).map(({ name, color }) => ({ name, color }));
  try { localStorage.setItem(SAVE_KEY, JSON.stringify({ numbers: [...floats(n)], named })); } catch { /* Playing without a save still works. */ }
}
function loadGame() {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVE_KEY));
    // Saves from before species existed are a bare list of numbers.
    const numbers = Array.isArray(saved) ? saved : saved?.numbers;
    if (Array.isArray(numbers) && numbers.length <= bufLen) {
      floats(numbers.length).set(numbers);
      const loaded = blood.bh_load(seed, buf, numbers.length);
      if (!loaded) return 0n;
      const n = blood.bh_species(loaded, buf, bufLen), bodies = [...floats(n)];
      roster = bodies.map((body, i) => plainRoster()[i] ?? {
        name: String(saved.named?.[i - PLAYER_TYPES]?.name || `Species ${i - PLAYER_TYPES + 1}`).slice(0, 18),
        color: COLORS.includes(saved.named?.[i - PLAYER_TYPES]?.color) ? saved.named[i - PLAYER_TYPES].color : COLORS[(i - PLAYER_TYPES) % COLORS.length],
        body,
      });
      return loaded;
    }
  } catch { /* No save, or one that cannot be read. */ }
  return 0n;
}
let seed = newSeed();
let game = loadGame() || blood.bh_new(seed);
const readInfo = () => {
  blood.bh_info(game, buf, 7);
  const [phase, round, money, budget, ours, theirs, enemyTypes] = floats(7);
  return { phase, round, money, budget, ours, theirs, enemyTypes };
};
const readUnits = () => { const n = blood.bh_units(game, buf, bufLen); return floats(n * FIELDS).slice(); };
const readGenes = () => { const n = blood.bh_genes(game, buf, bufLen); return floats(n * 5).slice(); };
const readSquads = () => {
  const n = blood.bh_squads(game, buf, bufLen), f = floats(n * 7);
  return Array.from({ length: n }, (_, i) => {
    const [id, species, x, z, price, goal, shape] = f.subarray(i * 7);
    return { id, species, x, z, price, goal, shape };
  });
};
const readStrain = (species, goal) => {
  blood.bh_strain(game, species, goal, buf, 12);
  const f = [...floats(12)];
  return { stats: f.slice(0, 5), price: f[5], generation: f[6], genes: f.slice(7) };
};
const readChanges = () => {
  const n = blood.bh_changes(game, buf, bufLen), f = floats(n * 16).slice();
  return Array.from({ length: n }, (_, i) => {
    const c = [...f.slice(i * 16, i * 16 + 16)];
    return { species: c[0], goal: c[1], generation: c[2], before: c.slice(3, 8), after: c.slice(8, 13), priceBefore: c[13], priceAfter: c[14], tested: c[15] };
  });
};
KINDS.forEach((k, i) => {
  blood.bh_type(i, buf, 5);
  k.base = [...floats(5)];
  k.ranged = k.base[3] > 3;
});
// Which enemies each player type is strong or weak against, straight from the Blood rules.
const edge = KINDS.map((_, kind) => KINDS.map((_, foe) => (kind < PLAYER_TYPES && foe >= PLAYER_TYPES ? blood.bh_edge(kind, foe) : 1)));
const list = names => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0]);
const foes = (kind, test) => KINDS.map((k, foe) => (foe < PLAYER_TYPES + info.enemyTypes && test(edge[kind][foe]) ? `${k.name}s` : '')).filter(Boolean);

// ---- Hidden battles ----
// While one battle plays, background workers fight the same placement many more times with
// different children in the squads. All of them count when the best units breed.
const TRIALS = 100, EXTRA_WAIT = 3000;
const trials = { run: 0, sent: 0, done: 0, active: false, setup: null, timelines: [] };
// A result is two counts, the unit records, then the battle's timeline.
const addTrial = result => {
  if (!result.length) return;
  const split = 2 + result[0] * 13, records = result.slice(2, split);
  floats(records.length).set(records);
  if (!blood.bh_add_trial(game, buf, records.length)) return;
  trials.done++;
  trials.timelines.push(samples(result.slice(split)));
};
function sendTrial(w) {
  if (!trials.active || trials.sent >= TRIALS || !w.ready) return;
  const first = w.run !== trials.run;
  w.run = trials.run;
  w.busy = true;
  w.port.postMessage({ trial: trials.sent++, ...(first ? trials.setup : {}) });
}
const workers = [];
function addWorker() {
  try {
    const w = { port: new Worker(new URL('worker.js', import.meta.url), { type: 'module' }), ready: false, busy: false, run: 0 };
    w.port.onmessage = ({ data }) => {
      w.busy = false;
      if (data.ready) w.ready = true;
      else if (trials.active && data.run === trials.run) addTrial(data.result);
      sendTrial(w);
    };
    w.port.onerror = () => workers.splice(workers.indexOf(w), 1);
    workers.push(w);
  } catch { /* Without workers the page fights a few hidden battles itself. */ }
}
for (let i = 0; i < Math.min(4, Math.max(1, (navigator.hardwareConcurrency || 2) - 1)); i++) addWorker();

function startTrials() {
  const n = blood.bh_save(game, buf, bufLen), saved = floats(n).slice();
  Object.assign(trials, { run: trials.run + 1, sent: 0, done: 0, active: true, timelines: [] });
  trials.setup = { run: trials.run, seed, save: saved, squads: readSquads() };
  for (const w of workers) if (!w.busy) sendTrial(w);
}
// Used only when the browser gave us no working background workers.
function trialHere() {
  if (!trials.active || workers.some(w => w.ready) || trials.sent >= TRIALS) return;
  const n = blood.bh_trial(game, trials.sent++, buf, bufLen);
  addTrial(floats(n).slice());
}
// A lost round drops the hidden battles at once. A won one gives them a moment to finish.
async function endTrials(won) {
  const until = performance.now() + (won && workers.some(w => w.ready) ? EXTRA_WAIT : 0);
  while (trials.done < TRIALS && performance.now() < until) await new Promise(r => setTimeout(r, 50));
  trials.active = false;
}

// ---- Scene ----
const canvas = $('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.shadowMap.enabled = true;
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x8e2030);
scene.fog = new THREE.Fog(0x8e2030, 80, 190);
const camera = new THREE.PerspectiveCamera(45, 1, 0.5, 400);
const controls = new OrbitControls(camera, canvas);
controls.target.set(0, 0, 3);
controls.maxPolarAngle = 1.35;
controls.minDistance = 15;
controls.maxDistance = 130;
controls.zoomToCursor = true;

scene.add(new THREE.HemisphereLight(0xffd9c0, 0x6b2a2a, 1.6));
const sun = new THREE.DirectionalLight(0xfff0d0, 2.6);
sun.position.set(-35, 50, 25);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
Object.assign(sun.shadow.camera, { left: -50, right: 50, top: 50, bottom: -50, far: 140 });
scene.add(sun);

const flat = (w, d, color, y, z = 0) => {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshLambertMaterial({ color }));
  m.rotation.x = -Math.PI / 2;
  m.position.set(0, y, z);
  m.receiveShadow = true;
  scene.add(m);
  return m;
};
flat(500, 500, 0x7a2a2c, -0.06);
flat(HALF_WIDTH * 2 + 3, DEPTH, 0xe3c793, 0, DEPTH / 2);
flat(HALF_WIDTH * 2 + 3, DEPTH, 0xb87a5e, 0, -DEPTH / 2);
flat(HALF_WIDTH * 2 + 3, 0.35, 0xf3e6cc, 0.02);

{ // Rocks around the edge, fixed layout.
  let s = 7;
  const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const rocks = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 0), new THREE.MeshLambertMaterial({ color: 0x5b2028, flatShading: true }), 130);
  const o = new THREE.Object3D();
  for (let i = 0; i < 130; i++) {
    const a = rnd() * Math.PI * 2, r = 54 + rnd() * 70, k = 1 + rnd() * 5;
    o.position.set(Math.cos(a) * r, 0, Math.sin(a) * r);
    o.rotation.set(rnd() * 3, rnd() * 3, 0);
    o.scale.set(k, k * (0.6 + rnd()), k);
    o.updateMatrix();
    rocks.setMatrixAt(i, o.matrix);
  }
  rocks.castShadow = true;
  scene.add(rocks);
}

// ---- Unit models ----
// A few simple shapes per type, facing +z, body radius 1. Each shape is tagged with the body part
// it belongs to, and the vertex shader below stretches the parts by the unit's genes.
const LEG = 0, BODY = 1, HEAD = 2, WEAPON = 3, SPIKE = 4, ARM = 5;
const NONE = [0, 0, 0], ALONG_Z = [0, 0, 1], ALONG_Y = [0, 1, 0];
const part = (kind, geo, shade, x, y, z, { rx = 0, rz = 0, pivot = [x, y, z], long = NONE } = {}) => {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.rotateX(rx); g.rotateZ(rz); g.translate(x, y, z);
  const n = g.attributes.position.count;
  const each = (name, v) => g.setAttribute(name, new THREE.BufferAttribute(Float32Array.from({ length: n * v.length }, (_, i) => v[i % v.length]), v.length));
  each('color', [shade, shade, shade]);
  each('aPart', [kind]);
  each('aPivot', pivot);
  each('aLong', long);
  return g;
};
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const ball = r => new THREE.IcosahedronGeometry(r, 1);
const cone = (r, h) => new THREE.ConeGeometry(r, h, 6);
const legs = (w = 0.36, gap = 0.38) => [-gap, gap].map(x => part(LEG, box(w, 0.9, w), 0.45, x, 0.45, 0));
const arms = (x, y, z = 0.35, w = 0.3) => [-x, x].map(s => part(ARM, box(w, w, 0.9), 0.8, s, y, z, { pivot: [s, y, 0] }));
// Spikes start at size zero and grow with Ferocity.
const spikes = (shoulder, y, head) => [
  ...[-shoulder, shoulder].map(x => part(SPIKE, cone(0.2, 0.9), 2.4, x, y + 0.4, 0, { rz: -Math.sign(x) * 0.5, pivot: [x, y, 0] })),
  part(SPIKE, cone(0.17, 0.9), 2.4, 0, head + 0.4, 0, { pivot: [0, head, 0] }),
  part(SPIKE, cone(0.17, 0.8), 2.4, 0, y, -0.7, { rx: -1.9, pivot: [0, y, -0.35] }),
];
const MODELS = [
  // Grunt: sword and shield.
  [...legs(), part(BODY, box(1.2, 1.3, 0.8), 1, 0, 1.5, 0), part(HEAD, ball(0.48), 1.5, 0, 2.6, 0), ...arms(0.75, 1.6), part(WEAPON, box(0.14, 0.2, 1.7), 2, 0.8, 1.6, 1.5, { pivot: [0.8, 1.6, 0.75], long: ALONG_Z }), part(ARM, box(0.9, 1.1, 0.16), 0.6, -0.65, 1.5, 0.85), ...spikes(0.55, 2.1, 3)],
  // Runner: leaning, two blades.
  [...legs(0.28), part(BODY, box(0.85, 1.4, 0.7), 1, 0, 1.5, 0.2, { rx: 0.35 }), part(HEAD, ball(0.44), 1.5, 0, 2.5, 0.5), ...arms(0.6, 1.5, 0.4, 0.22), ...[-0.65, 0.65].map(x => part(WEAPON, cone(0.16, 1.4), 2, x, 1.5, 1.4, { rx: 1.57, pivot: [x, 1.5, 0.75], long: ALONG_Z })), ...spikes(0.4, 2.1, 2.9)],
  // Brute: wide, with a club.
  [...legs(0.5), part(BODY, box(1.4, 1.4, 0.9), 1, 0, 1.6, 0), part(HEAD, ball(0.4), 1.7, 0, 2.6, 0.1), ...arms(0.85, 1.7, 0.3, 0.38), part(WEAPON, box(0.24, 0.24, 1), 0.5, 0.85, 1.7, 1, { pivot: [0.85, 1.7, 0.6], long: ALONG_Z }), part(WEAPON, ball(0.36), 0.35, 0.85, 1.7, 1.55, { pivot: [0.85, 1.7, 0.6], long: ALONG_Z }), ...spikes(0.65, 2.25, 2.95)],
  // Archer: hood and bow.
  [...legs(0.28), part(BODY, box(0.9, 1.3, 0.6), 1, 0, 1.5, 0), part(HEAD, cone(0.6, 1.1), 0.7, 0, 2.8, 0), ...arms(0.55, 1.6, 0.4, 0.2), part(WEAPON, new THREE.TorusGeometry(0.9, 0.08, 4, 10, Math.PI), 0.4, 0, 1.6, 0.9, { rz: -Math.PI / 2, long: ALONG_Y }), ...spikes(0.42, 2.1, 3.2)],
  // Raider: horns and an axe.
  [...legs(), part(BODY, box(1.3, 1.3, 0.8), 1, 0, 1.5, 0), part(HEAD, ball(0.48), 0.6, 0, 2.6, 0), part(HEAD, cone(0.15, 0.7), 2.2, -0.45, 3, 0, { rz: 0.5 }), part(HEAD, cone(0.15, 0.7), 2.2, 0.45, 3, 0, { rz: -0.5 }), part(WEAPON, box(0.14, 0.7, 1.5), 1.8, 0.85, 1.6, 0.8)],
  // Spitter: hunched, big head.
  [...legs(0.3), part(BODY, box(0.9, 0.9, 1), 1, 0, 1.3, 0), part(HEAD, ball(0.75), 1.2, 0, 2.2, 0.5), part(HEAD, cone(0.3, 0.7), 0.4, 0, 2.1, 1.3, { rx: 1.57 })],
  // Hound: low, on four legs.
  [part(BODY, box(0.8, 0.7, 1.9), 1, 0, 1, 0), part(HEAD, box(0.6, 0.6, 0.7), 0.7, 0, 1.4, 1.2), part(HEAD, box(0.35, 0.25, 0.5), 1.6, 0, 1.3, 1.7), ...[[-0.3, 0.7], [0.3, 0.7], [-0.3, -0.7], [0.3, -0.7]].map(([x, z]) => part(LEG, box(0.2, 0.8, 0.2), 0.45, x, 0.4, z)), part(BODY, cone(0.12, 0.8), 0.6, 0, 1.4, -1.2, { rx: -1 })],
  // Ogre: horned giant.
  [...legs(0.55), part(BODY, box(1.9, 1.7, 1.3), 1, 0, 1.7, 0), part(HEAD, ball(0.5), 0.7, 0, 2.8, 0.3), part(HEAD, cone(0.2, 1), 2.2, -0.6, 3.2, 0.3, { rz: 0.7 }), part(HEAD, cone(0.2, 1), 2.2, 0.6, 3.2, 0.3, { rz: -0.7 }), part(WEAPON, box(0.5, 0.5, 2), 0.4, 1.2, 1.7, 1.1)],
  // Shieldback: hides behind a wall of a shield.
  [...legs(), part(BODY, box(1.2, 1.2, 0.8), 0.8, 0, 1.4, 0), part(HEAD, ball(0.4), 1.3, 0, 2.3, 0), part(ARM, box(1.9, 2.1, 0.22), 1.5, 0, 1.4, 0.8), part(ARM, ball(0.3), 2.2, 0, 1.4, 0.95)],
  // Berserker: two big blades held high.
  [...legs(0.3), part(BODY, box(1.1, 1.3, 0.7), 1, 0, 1.5, 0.1, { rx: 0.25 }), part(HEAD, cone(0.45, 1), 0.6, 0, 2.7, 0.3), part(WEAPON, box(0.12, 1.7, 0.5), 2, 0.9, 2.4, 0.4), part(WEAPON, box(0.12, 1.7, 0.5), 2, -0.9, 2.4, 0.4)],
  // Hexer: robe, tall hat and a staff.
  [part(BODY, cone(0.95, 2.4), 1, 0, 1.2, 0), part(HEAD, ball(0.42), 1.8, 0, 2.4, 0), part(HEAD, cone(0.55, 1.5), 0.5, 0, 3.3, 0), part(WEAPON, box(0.12, 2.8, 0.12), 0.4, 0.85, 1.5, 0.5), part(WEAPON, ball(0.28), 2.4, 0.85, 3, 0.5)],
  // Warlord: crowned giant with a huge blade.
  [...legs(0.5), part(BODY, box(1.6, 1.6, 1.1), 1.6, 0, 1.7, 0), part(HEAD, ball(0.5), 2.4, 0, 2.8, 0.1), ...[-0.4, 0, 0.4].map(x => part(HEAD, cone(0.14, 0.7), 5, x, 3.4, 0.1)), part(WEAPON, box(0.25, 0.6, 2.6), 5, 1.1, 1.8, 1.3)],
];
// How genes shape a body. Change the look of a trait here. With every gene at 1 nothing moves.
const SHAPE_VARS = `
attribute float aPart; attribute vec3 aPivot; attribute vec3 aLong;
attribute vec4 aGenes; attribute float aAgility;
`;
const SHAPE = `
{
  float tough = aGenes.x, strength = aGenes.y, ferocity = aGenes.z, reach = aGenes.w;
  float width = clamp(pow(tough, 0.25) * pow(aAgility, -0.3), 0.55, 1.8);
  float legLength = clamp(pow(aAgility, 0.5), 0.7, 2.2);
  float muscle = clamp(pow(strength, 0.5), 0.6, 2.8);
  vec3 q = transformed - aPivot;
  if (aPart < 0.5) {
    transformed.y *= legLength;
    transformed.x *= width;
  } else {
    if (aPart < 1.5) transformed.xz *= width;
    else if (aPart > 2.5) {
      if (aPart < 3.5) q *= mix(vec3(muscle), vec3(clamp(pow(reach, 0.7) * pow(strength, 0.25), 0.6, 4.0)), aLong);
      else if (aPart < 4.5) q *= clamp((ferocity - 1.0) * 1.1, 0.0, 2.2);
      else q *= muscle;
      transformed = aPivot * vec3(width, 1.0, 1.0) + q;
    }
    transformed.y += 0.9 * (legLength - 1.0);
  }
  transformed.z += transformed.y * clamp((aAgility - 1.0) * 0.14, 0.0, 0.55);
}
`;
const shaped = material => {
  material.onBeforeCompile = shader => {
    shader.vertexShader = SHAPE_VARS + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>\n${SHAPE}`);
  };
  return material;
};
const meshes = MODELS.map(parts => {
  const m = new THREE.InstancedMesh(mergeGeometries(parts), shaped(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true })), MAX_UNITS);
  m.customDepthMaterial = shaped(new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking }));
  m.geometry.setAttribute('aGenes', new THREE.InstancedBufferAttribute(new Float32Array(MAX_UNITS * 4), 4));
  m.geometry.setAttribute('aAgility', new THREE.InstancedBufferAttribute(new Float32Array(MAX_UNITS), 1));
  m.setColorAt(0, new THREE.Color());
  m.castShadow = true;
  m.frustumCulled = false;
  m.count = 0;
  scene.add(m);
  return m;
});
// See-through copies of the player's models, for a squad that is being dragged.
const phantoms = meshes.slice(0, PLAYER_TYPES).map(mesh => {
  const geo = mesh.geometry.clone();
  geo.setAttribute('aGenes', new THREE.InstancedBufferAttribute(new Float32Array(20 * 4), 4));
  geo.setAttribute('aAgility', new THREE.InstancedBufferAttribute(new Float32Array(20), 1));
  const m = new THREE.InstancedMesh(geo, shaped(new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true, transparent: true, opacity: 0.55 })), 20);
  m.setColorAt(0, new THREE.Color());
  m.frustumCulled = false;
  m.count = 0;
  scene.add(m);
  return m;
});
const shots = new THREE.InstancedMesh(box(0.12, 0.12, 1.1), new THREE.MeshBasicMaterial(), 400);
shots.setColorAt(0, new THREE.Color());
shots.frustumCulled = false;
shots.count = 0;
scene.add(shots);

const tint = new THREE.Color();

// ---- Pictures for the unit cards: the real model, shaped by the average genes of the strain ----
const PORTRAIT_W = 124, PORTRAIT_H = 184;
const studio = new THREE.Scene();
studio.background = new THREE.Color(0xe3c793);
studio.add(new THREE.HemisphereLight(0xffffff, 0x8a5a4a, 2));
const lamp = new THREE.DirectionalLight(0xfff0d0, 2.4);
lamp.position.set(-3, 5, 6);
studio.add(lamp);
const lens = new THREE.OrthographicCamera(-1.5, 1.5, 4.3, -0.15, 0.1, 40);
lens.position.set(5, 3.2, 9);
lens.lookAt(0, 0, 0);
const sitters = MODELS.slice(0, PLAYER_TYPES).map((_, i) => {
  const geo = meshes[i].geometry.clone();
  geo.setAttribute('aGenes', new THREE.InstancedBufferAttribute(new Float32Array(4), 4));
  geo.setAttribute('aAgility', new THREE.InstancedBufferAttribute(new Float32Array(1), 1));
  const m = new THREE.InstancedMesh(geo, meshes[i].material, 1);
  m.setColorAt(0, new THREE.Color());
  m.frustumCulled = false;
  studio.add(m);
  return m;
});
function drawPortrait(kind, color, g, canvas2d) {
  sitters.forEach((m, i) => { m.visible = i === kind; });
  const m = sitters[kind], k = Math.min(1.5, g[0] ** 0.25);
  m.geometry.attributes.aGenes.setXYZW(0, g[0], g[1], g[2], g[3]);
  m.geometry.attributes.aAgility.setX(0, g[4]);
  m.geometry.attributes.aGenes.needsUpdate = m.geometry.attributes.aAgility.needsUpdate = true;
  m.setMatrixAt(0, new THREE.Matrix4().makeScale(k, k, k));
  m.setColorAt(0, tint.set(color));
  m.instanceColor.needsUpdate = true;
  m.instanceMatrix.needsUpdate = true;
  // Draw it in a corner of the main canvas and copy it out before the next frame paints over it.
  const ratio = renderer.getPixelRatio(), w = PORTRAIT_W / ratio, h = PORTRAIT_H / ratio;
  renderer.setScissorTest(true);
  renderer.setViewport(0, 0, w, h);
  renderer.setScissor(0, 0, w, h);
  renderer.render(studio, lens);
  canvas2d.getContext('2d').drawImage(canvas, 0, canvas.height - PORTRAIT_H, PORTRAIT_W, PORTRAIT_H, 0, 0, PORTRAIT_W, PORTRAIT_H);
  renderer.setScissorTest(false);
  renderer.setViewport(0, 0, innerWidth, innerHeight);
}

const ghost = new THREE.Mesh(new THREE.CircleGeometry(4, 40), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5, depthWrite: false }));
ghost.rotation.x = -Math.PI / 2;
ghost.visible = false;
scene.add(ghost);

// ---- Drawing the units ----
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
let units, genes, looks, arrows, squadColors;
// Genes only change between battles, so they are read when the armies do.
function readArmies() {
  units = readUnits();
  genes = readGenes();
  squadColors = new Map(readSquads().map(q => [q.id, roster[q.species].color]));
  looks = [];
  arrows = [];
}
readArmies();
const dummy = new THREE.Object3D(), a = new THREE.Vector3(), b = new THREE.Vector3();

function drawUnits(dt) {
  const all = [...meshes, ...phantoms], counts = all.map(() => 0), held = drag?.moving ? drag.squad.id : 0, n = units.length / FIELDS;
  for (let i = 0; i < n; i++) {
    const o = i * FIELDS, x = units[o], z = units[o + 1], health = units[o + 2], team = units[o + 3], kind = units[o + 4], ready = units[o + 7], size = units[o + 8];
    const look = looks[i] ??= { angle: team ? 0 : Math.PI, dead: 0, x, z, walk: i };
    const t = units[o + 6] * FIELDS;
    if (info.phase === FIGHTING && health > 0 && t !== o) {
      const want = Math.atan2(units[t] - x, units[t + 1] - z);
      look.angle += Math.atan2(Math.sin(want - look.angle), Math.cos(want - look.angle)) * Math.min(1, dt * 10);
    }
    const moved = Math.hypot(x - look.x, z - look.z);
    look.x = x; look.z = z; look.walk += moved * 2.2;
    if (health <= 0) look.dead += dt;
    if (look.dead > 1.6) continue;
    const fall = Math.min(1, look.dead * 4);
    const lunge = health > 0 && ready < 0.25 && !calm ? Math.sin(ready * 4 * Math.PI) * 0.5 : 0;
    dummy.position.set(x + Math.sin(look.angle) * lunge, (calm ? 0 : Math.abs(Math.sin(look.walk)) * 0.18 * Math.min(1, moved * 20)) - Math.max(0, look.dead - 0.8) * 1.5 + fall * size * 0.4, z + Math.cos(look.angle) * lunge);
    dummy.rotation.set(-fall * Math.PI / 2, look.angle, 0, 'YXZ');
    dummy.scale.setScalar(size);
    dummy.updateMatrix();
    const which = held && !team && units[o + 5] === held ? KINDS.length + kind : kind, mesh = all[which], k = counts[which]++;
    mesh.setMatrixAt(k, dummy.matrix);
    const g = i * 5;
    mesh.geometry.attributes.aGenes.setXYZW(k, genes[g], genes[g + 1], genes[g + 2], genes[g + 3]);
    mesh.geometry.attributes.aAgility.setX(k, genes[g + 4]);
    // Wounded units darken.
    mesh.setColorAt(k, tint.set(team ? KINDS[kind].color : squadColors.get(units[o + 5])).multiplyScalar((0.35 + 0.65 * health) * (lit && units[o + 5] !== lit && !team ? 0.35 : 1)));
  }
  all.forEach((m, k) => {
    m.count = counts[k];
    m.instanceMatrix.needsUpdate = true;
    m.instanceColor.needsUpdate = true;
    m.geometry.attributes.aGenes.needsUpdate = true;
    m.geometry.attributes.aAgility.needsUpdate = true;
  });
  let k = 0;
  arrows = arrows.filter(s => (s.t += dt * s.rate) < 1);
  for (const s of arrows.slice(-400)) {
    const at = (v, t) => v.set(s.x0 + (s.x1 - s.x0) * t, 1 + Math.sin(t * Math.PI) * s.arc, s.z0 + (s.z1 - s.z0) * t);
    at(a, s.t); at(b, Math.min(1.05, s.t + 0.05));
    dummy.position.copy(a);
    dummy.scale.setScalar(1);
    dummy.lookAt(b);
    dummy.updateMatrix();
    shots.setMatrixAt(k, dummy.matrix);
    shots.setColorAt(k++, tint.set(s.color));
  }
  shots.count = k;
  shots.instanceMatrix.needsUpdate = true;
  shots.instanceColor.needsUpdate = true;
}

// Before the round, a label floats over every squad and every enemy group. A squad's label is on a
// pole standing at its centre, and is also the handle for picking it up.
let labels = [], lit = 0, drag = null;
function readLabels() {
  labels = [];
  if (info.phase === PLACING) {
    const groups = new Map();
    for (let o = 0; o < units.length; o += FIELDS) {
      const team = units[o + 3], key = `${team} ${units[o + 5]}`;
      if (!groups.has(key)) groups.set(key, { team, kind: units[o + 4], n: 0, x: 0, far: Infinity, y: 0 });
      const g = groups.get(key);
      g.n++;
      g.x += units[o];
      g.far = Math.min(g.far, units[o + 1]);
      // Clear of the tallest unit, whose legs grow with Agility.
      g.y = Math.max(g.y, units[o + 8] * (3.6 + 1.2 * Math.max(0, Math.sqrt(genes[o / FIELDS * 5 + 4]) - 1)));
    }
    for (const g of groups.values()) {
      if (!g.team) continue;
      const el = document.createElement('span'), beaten = KINDS.slice(0, PLAYER_TYPES).filter((_, k) => edge[k][g.kind] > 1).map(k => `${k.name}s`);
      el.innerHTML = `${g.n} ${KINDS[g.kind].name}${g.n > 1 ? 's' : ''}<small>weak to ${list(beaten)}</small>`;
      labels.push({ el, kind: g.kind, x: g.x / g.n, z: g.far, y: g.y });
    }
    for (const s of readSquads()) {
      const el = document.createElement('button');
      el.innerHTML = `<i style="background:${hex(roster[s.species].color)}"></i>${GOALS[s.goal]}<u></u>`;
      el.setAttribute('aria-label', `${roster[s.species].name}, ${GOALS[s.goal].toLowerCase()}. Take back for ${s.price} coins.`);
      el.addEventListener('pointerenter', () => {
        if (drag) return;
        lit = s.id;
        ghost.visible = false;
        say(`${roster[s.species].name}, goal: ${GOALS[s.goal].toLowerCase()}. Drag to move them, or click to take them back for ${s.price} coins.`);
      });
      el.addEventListener('pointerleave', () => { if (!drag) lit = 0; });
      el.addEventListener('pointerdown', e => {
        if (!e.isPrimary || e.button !== 0) return;
        // Touch would otherwise keep sending every move to this label.
        if (el.hasPointerCapture(e.pointerId)) el.releasePointerCapture(e.pointerId);
        const p = fieldPoint(e);
        drag = { squad: s, sx: e.clientX, sy: e.clientY, dx: p ? s.x - p.x : 0, dz: p ? s.z - p.z : 0, moving: false };
        lit = s.id;
      });
      // The keyboard has no pointer events; its click has no detail.
      el.addEventListener('click', e => { if (e.detail === 0) takeBack(s); });
      labels.push({ el, id: s.id, x: s.x, z: s.z, y: groups.get(`0 ${s.id}`).y });
    }
  }
  $('labels').replaceChildren(...labels.map(l => l.el));
  for (const l of labels) { l.w = l.el.offsetWidth; l.h = l.el.offsetHeight; l.pole = l.el.querySelector('u'); }
  if (strains.length) refreshTraits();
}
const toScreen = (x, y, z) => {
  a.set(x, y, z).project(camera);
  return { x: (a.x + 1) / 2 * innerWidth, y: (1 - a.y) / 2 * innerHeight, behind: a.z > 1 };
};
function drawLabels() {
  const taken = [];
  const spots = labels.map(l => ({ l, ...toScreen(l.x, l.y, l.z) })).sort((p, q) => q.y - p.y);
  for (const s of spots) {
    const { l } = s;
    l.el.hidden = s.behind;
    if (s.behind) continue;
    // Labels that would cover each other stack upwards.
    for (let moved = true; moved;) {
      moved = false;
      for (const t of taken) {
        if (Math.abs(t.x - s.x) < (t.w + l.w) / 2 + 3 && s.y > t.y - t.h - 3 && s.y - l.h < t.y + 3) { s.y = t.y - t.h - 4; moved = true; }
      }
    }
    taken.push({ x: s.x, y: s.y, w: l.w, h: l.h });
    l.el.style.transform = `translate(${s.x}px, ${s.y}px) translate(-50%, -100%)`;
    if (l.pole) l.pole.style.height = `${Math.max(0, toScreen(l.x, 0, l.z).y - s.y)}px`;
  }
}

// A ranged unit whose cooldown just restarted has fired: show it.
function addShots(before) {
  for (let o = 0; o < units.length; o += FIELDS) {
    const kind = units[o + 4];
    if (!KINDS[kind].ranged || units[o + 7] >= before[o + 7] || units[o + 2] <= 0) continue;
    const t = units[o + 6] * FIELDS, d = Math.hypot(units[t] - units[o], units[t + 1] - units[o + 1]);
    arrows.push({ x0: units[o], z0: units[o + 1], x1: units[t], z1: units[t + 1], t: 0, rate: 30 / Math.max(d, 3), arc: d * 0.15, color: units[o + 3] ? 0xff8a3a : 0xfff6dc });
  }
}

// ---- Interface ----
let info = readInfo(), picked = 0, speed = 1, pointer = null;
let goal = 0, strains = [];
const pct = (now, was) => { const p = Math.round((now / was - 1) * 100); return `${p > 0 ? '+' : p < 0 ? '−' : '±'}${Math.abs(p)}%`; };
const BARS = [['Health', s => s[0]], ['Damage', s => s[1] * s[2]], ['Range', s => s[3]], ['Speed', s => s[4]]];
function buildCards() {
  $('roster').replaceChildren(...roster.map((r, i) => {
    const el = document.createElement('button');
    el.className = 'unit';
    el.setAttribute('role', 'radio');
    el.innerHTML = `<canvas width="${PORTRAIT_W}" height="${PORTRAIT_H}" aria-hidden="true"></canvas><div class="about"><div class="top"><b>${esc(r.name)}</b><span class="price"></span></div><dl>${BARS.map(([label]) => `<dt>${label}</dt><dd><span></span></dd>`).join('')}</dl></div>`;
    el.addEventListener('click', () => pick(i));
    return el;
  }));
  $('roster').classList.toggle('many', roster.length > PLAYER_TYPES);
}
buildCards();
GOALS.forEach((name, i) => {
  const el = document.createElement('button');
  el.textContent = name;
  el.setAttribute('role', 'radio');
  el.addEventListener('click', () => { goal = i; refreshCards(); refresh(); showGhost(); });
  $('goals').append(el);
});

// Cards show each type as bred for the chosen goal.
function refreshCards() {
  strains = roster.map((_, i) => readStrain(i, goal));
  [...$('roster').children].forEach((el, i) => {
    const s = strains[i];
    el.querySelector('.price').textContent = s.price;
    drawPortrait(roster[i].body, roster[i].color, s.genes, el.querySelector('canvas'));
    el.querySelectorAll('dd span').forEach((bar, b) => {
      const f = BARS[b][1], top = Math.max(...strains.map(x => f(x.stats)));
      bar.style.width = `${Math.max(4, f(s.stats) / top * 100)}%`;
    });
  });
  [...$('goals').children].forEach((el, i) => el.setAttribute('aria-checked', i === goal));
  refreshTraits();
}

TRAITS.forEach(([name, about]) => {
  const el = document.createElement('div');
  el.title = about;
  el.innerHTML = `<span>${name}</span> <b></b><div class="meter"><i></i></div>`;
  $('genes').append(el);
});
// Meters run from ×0.4 to ×10 on a scale where doubling is always the same distance.
const along = x => Math.log(x / 0.4) / Math.log(25) * 100;
function refreshTraits() {
  const s = strains[picked], top = Math.max(...s.genes), start = along(1);
  const favoured = s.genes.map(x => x > 1.1 && x > top * 0.8);
  const names = TRAITS.filter((_, i) => favoured[i]).map(t => t[0]);
  const kind = roster[picked].body, good = foes(kind, x => x > 1), bad = foes(kind, x => x < 1);
  $('matchup').innerHTML = `<b>${esc(roster[picked].name)}</b> ${good.length ? `<span class="up">hit ${list(good)} twice as hard</span>` : ''}${good.length && bad.length ? ', but ' : ''}${bad.length ? `<span class="dn">${list(bad)} half as hard</span>` : ''}.`;
  for (const l of labels) if (l.kind !== undefined) l.el.className = edge[kind][l.kind] > 1 ? 'good' : edge[kind][l.kind] < 1 ? 'bad' : '';
  $('lineage').textContent = `${roster[picked].name}, ${GOALS[goal].toLowerCase()}, generation ${s.generation}. ${names.length ? `Favouring ${names.join(' and ')}.` : 'No clear favourite trait yet.'}`;
  [...$('genes').children].forEach((el, i) => {
    const at = along(s.genes[i]);
    el.className = favoured[i] ? 'fav' : '';
    el.querySelector('b').textContent = `×${s.genes[i].toFixed(1)}`;
    const bar = el.querySelector('i');
    bar.style.left = `${Math.min(at, start)}%`;
    bar.style.width = `${Math.max(1.5, Math.abs(at - start))}%`;
  });
}
const say = text => { $('message').textContent = text; };
const HINT = 'Look at what the enemy brought, then place squads that beat it. Drag a squad by its label to move it, or click the label to take it back.';
// A new enemy type joins when the count rises from the round before; the newest is the last in.
let knownTypes = 0;
function greet() {
  const joined = knownTypes && info.enemyTypes > knownTypes;
  knownTypes = info.enemyTypes;
  say(joined ? `New enemy: ${KINDS[PLAYER_TYPES + info.enemyTypes - 1].name}s lead this wave.` : HINT);
}

function refresh() {
  const was = info.phase;
  info = readInfo();
  if (info.phase === PLACING || info.phase !== was) readLabels();
  $('round').textContent = `Round ${info.round}`;
  $('ours').textContent = info.ours;
  $('theirs').textContent = info.theirs;
  $('coins').textContent = info.money;
  const placing = info.phase === PLACING;
  $('start').hidden = !placing;
  $('start').disabled = info.ours === 0;
  $('speed').hidden = placing;
  $('restart').hidden = !placing;
  for (const el of $('goals').children) el.disabled = !placing;
  [...$('roster').children].forEach((el, i) => {
    el.disabled = !placing || strains[i].price > info.money;
    el.setAttribute('aria-checked', i === picked);
  });
}
function pick(i) { picked = i; $('roster').children[i].scrollIntoView({ block: 'nearest', inline: 'nearest' }); refreshTraits(); refresh(); showGhost(); }

function start() {
  if (info.phase !== PLACING || info.ours === 0) return;
  startTrials();
  if (!blood.bh_start(game)) return;
  ghost.visible = false;
  $('about').open = false;
  refresh();
}
function next() {
  if (!blood.bh_next(game)) return;
  $('result').hidden = true;
  readArmies();
  refreshCards();
  refresh();
  greet();
}
// When a bloodline has drifted far enough, offer to make it a species of its own.
function offerSpecies(changes) {
  $('offers').replaceChildren(...changes.filter(c => blood.bh_can_split(game, c.species, c.goal)).map(c => {
    const from = roster[c.species], s = readStrain(c.species, c.goal), el = document.createElement('div');
    const free = COLORS.filter(x => !roster.some(r => r.color === x)), taken = roster.map(r => r.name.toLowerCase());
    const top = s.genes.indexOf(Math.max(...s.genes));
    let color = free[0];
    el.className = 'offer';
    el.innerHTML = `<canvas width="${PORTRAIT_W}" height="${PORTRAIT_H}" aria-hidden="true"></canvas><div>
      <h3>A new species?</h3>
      <p>Your ${esc(from.name)} bred to ${GOAL_VERBS[c.goal]} have changed so much that they could be a species of their own. They would get their own card, and ${esc(from.name)} would start that goal afresh.</p>
      <label>Name <input maxlength="18" autocomplete="off" spellcheck="false"></label>
      <div class="swatches" role="radiogroup" aria-label="Color">${free.map(x => `<button role="radio" data-color="${x}" aria-label="${hex(x)}" style="background:${hex(x)}"></button>`).join('')}</div>
      <div class="choose"><button class="go">Name this species</button> <button>Not yet</button></div></div>`;
    const input = el.querySelector('input'), swatches = [...el.querySelectorAll('.swatches button')];
    input.value = NAMES[top].find(n => !taken.includes(n.toLowerCase())) ?? `${from.name} II`.slice(0, 18);
    const paint = () => {
      swatches.forEach(b => b.setAttribute('aria-checked', Number(b.dataset.color) === color));
      drawPortrait(from.body, color, s.genes, el.querySelector('canvas'));
    };
    swatches.forEach(b => b.addEventListener('click', () => { color = Number(b.dataset.color); paint(); }));
    const [yes, no] = el.querySelectorAll('.choose button');
    const accept = () => {
      const name = input.value.trim();
      if (!name || roster.some(r => r.name.toLowerCase() === name.toLowerCase())) {
        input.setCustomValidity(name ? 'You already have units with that name.' : 'Give them a name first.');
        input.reportValidity();
        return;
      }
      const id = blood.bh_split(game, c.species, c.goal);
      if (id < 0) return;
      roster[id] = { name, color, body: from.body };
      save();
      buildCards();
      goal = c.goal;
      picked = id;
      refreshCards();
      refresh();
      // Other offers may now share a color or be over the limit, so draw them again.
      offerSpecies(changes);
      const done = document.createElement('p');
      done.className = 'named';
      done.textContent = `${name} have joined your army.`;
      $('offers').prepend(done);
    };
    yes.addEventListener('click', accept);
    input.addEventListener('input', () => input.setCustomValidity(''));
    input.addEventListener('keydown', e => { if (e.key === 'Enter') accept(); });
    no.addEventListener('click', () => { blood.bh_keep(game, c.species, c.goal); save(); el.remove(); });
    paint();
    return el;
  }));
}

async function finish() {
  const won = info.phase === WON;
  if (won && trials.done < TRIALS) say('Breeding the best units…');
  await endTrials(won);
  say('');
  blood.bh_evolve(game);
  $('verdict').textContent = won ? 'Victory' : info.phase === LOST ? 'Defeat' : 'Nobody left';
  $('summary').textContent = won ? `${info.ours} of your units survived round ${info.round}.`
    : info.phase === LOST ? `${info.theirs} enemies survived. The same wave is waiting for you, so try a different mix.`
    : 'Both sides fell at once. The same wave is waiting for you.';
  $('next').textContent = won ? `Go to round ${info.round + 1}` : 'Try again';
  save();
  const changes = readChanges();
  $('tested').textContent = `${(trials.done + 1).toLocaleString('en-US')} battles fought with your placement, ${changes.reduce((n, c) => n + c.tested, 0).toLocaleString('en-US')} units scored.`;
  $('report').innerHTML = changes.map(c => `<li><b>${esc(roster[c.species].name)}</b> <span class="aim">${GOALS[c.goal]}, generation ${c.generation}</span>
    <span class="price">${c.priceBefore === c.priceAfter ? `${c.priceAfter} coins` : `${c.priceBefore} → ${c.priceAfter} coins`}</span>
    <div class="traits">${TRAITS.map(([t], i) => `<span class="${{ '+': 'up', '−': 'dn' }[pct(c.after[i], c.before[i])[0]] ?? ''}">${t} <b>${pct(c.after[i], c.before[i])}</b></span>`).join('')}</div></li>`).join('');
  offerSpecies(changes);
  const n = blood.bh_timeline(game, buf, bufLen), battle = samples(floats(n * 5).slice());
  $('result').hidden = false;
  $('result').scrollTop = 0;
  showChart(battle, trials.timelines);
  $('next').focus({ preventScroll: true });
}
$('start').addEventListener('click', start);
$('next').addEventListener('click', next);
// Starting over throws away every evolved squad, so it takes a second click.
let sure = 0;
$('restart').addEventListener('click', () => {
  if (!sure) {
    $('restart').textContent = 'Lose all progress?';
    sure = setTimeout(() => { sure = 0; $('restart').textContent = 'New game'; }, 4000);
    return;
  }
  clearTimeout(sure);
  sure = 0;
  $('restart').textContent = 'New game';
  blood.bh_free(game);
  seed = newSeed();
  game = blood.bh_new(seed);
  roster = plainRoster();
  picked = 0;
  buildCards();
  save();
  knownTypes = 0;
  readArmies();
  refreshCards();
  refresh();
  greet();
});
$('speed').addEventListener('click', () => { speed = speed === 4 ? 1 : speed * 2; $('speed').textContent = `Speed ${speed}×`; });
addEventListener('keydown', e => {
  if (e.target.tagName !== 'INPUT' && e.key >= '1' && e.key <= '9' && $('roster').children[e.key - 1]?.disabled === false) pick(e.key - 1);
});

// ---- Placing: a click places or removes, a drag turns the camera ----
const ray = new THREE.Raycaster(), ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit = new THREE.Vector3();
function fieldPoint(e) {
  const r = canvas.getBoundingClientRect();
  ray.setFromCamera({ x: (e.clientX - r.left) / r.width * 2 - 1, y: 1 - (e.clientY - r.top) / r.height * 2 }, camera);
  return ray.ray.intersectPlane(ground, hit) ? { x: hit.x, z: hit.z } : null;
}
// Overlapping squads never share a centre, so the ground near one always means that squad.
const squadAt = p => readSquads().find(s => Math.hypot(s.x - p.x, s.z - p.z) < 1.3);
function takeBack(s) {
  if (!blood.bh_remove(game, s.id)) return;
  lit = 0;
  say(`${roster[s.species].name} taken back for ${s.price} coins.`);
  readArmies();
  refresh();
  showGhost();
}
// A squad's label is its handle: click to take the squad back, drag to move it.
addEventListener('pointermove', e => {
  if (!drag || (!drag.moving && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < 6)) return;
  drag.moving = true;
  const p = fieldPoint(e);
  if (!p) return;
  const at = { x: p.x + drag.dx, z: p.z + drag.dz };
  // The squad really moves as it is dragged, so what you see is where each unit will stand. Over a
  // spot it cannot take, it waits at the last good one.
  const ok = blood.bh_move(game, drag.squad.id, at.x, at.z);
  if (ok) {
    readArmies();
    Object.assign(labels.find(l => l.id === drag.squad.id), at);
  }
  ghost.visible = true;
  ghost.position.set(at.x, 0.06, at.z);
  ghost.material.color.set(ok ? 0xf5b83d : 0xc0202f);
});
const drop = e => {
  if (!drag) return;
  const { squad, moving } = drag;
  drag = null;
  lit = 0;
  const cancelled = e.type === 'pointercancel';
  if (!moving) return cancelled ? showGhost() : takeBack(squad);
  if (cancelled) blood.bh_move(game, squad.id, squad.x, squad.z);
  else say(`${roster[squad.species].name} moved.`);
  readArmies();
  refresh();
  pointer = null;
  showGhost();
};
addEventListener('pointerup', drop);
addEventListener('pointercancel', drop);
function showGhost() {
  if (drag) return;
  const over = info.phase === PLACING && pointer && Math.abs(pointer.x) < HALF_WIDTH && pointer.z > 0 && pointer.z < DEPTH;
  ghost.visible = !!over;
  const s = over && squadAt(pointer), at = s || pointer;
  lit = s ? s.id : 0;
  if (!over) return;
  if (s) say(`${roster[s.species].name}, goal: ${GOALS[s.goal].toLowerCase()}. Click to take them back for ${s.price} coins.`);
  ghost.position.set(at.x, 0.06, at.z);
  ghost.material.color.set(s ? 0xf5b83d : blood.bh_quote(game, picked, goal, pointer.x, pointer.z) >= 0 ? 0x2f7fd0 : 0xc0202f);
}
let down = null;
canvas.addEventListener('pointerdown', e => { down = e.isPrimary && e.button === 0 ? { x: e.clientX, y: e.clientY } : null; });
canvas.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') { pointer = fieldPoint(e); showGhost(); } });
canvas.addEventListener('pointerleave', () => { pointer = null; showGhost(); });
canvas.addEventListener('pointerup', e => {
  if (!down || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 6 || info.phase !== PLACING) return;
  down = null;
  const p = fieldPoint(e);
  if (!p) return;
  const s = squadAt(p);
  if (s) return takeBack(s);
  const id = blood.bh_place(game, picked, goal, p.x, p.z);
  if (id < 0) return say(REASONS[id] ?? 'That squad cannot go there.');
  say(`${roster[picked].name} placed. Goal: ${GOALS[goal].toLowerCase()}.`);
  // Leave the new squad and this message alone until the pointer moves.
  pointer = null;
  readArmies();
  refresh();
  showGhost();
});

// ---- Loop ----
let lastWide = null;
function resize() {
  const w = innerWidth, h = innerHeight;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  // Narrow screens stand further back so the whole field stays in view.
  const back = Math.max(1, 1.25 / camera.aspect), wide = w > h;
  // Slide the picture up so the field is not hidden behind the shop.
  camera.setViewOffset(w, h, 0, document.querySelector('footer').offsetHeight * 0.4, w, h);
  // Keep the player's own camera angle unless the screen was turned.
  if (wide === lastWide) return;
  lastWide = wide;
  camera.position.set(0, 54 * back, 3 + 56 * back);
  controls.maxDistance = 130 * back;
  scene.fog.near = 80 * back;
  scene.fog.far = 190 * back;
}
addEventListener('resize', resize);
resize();

let last = performance.now(), owed = 0;
renderer.setAnimationLoop(now => {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (info.phase === FIGHTING) {
    owed += dt * speed;
    while (owed >= STEP && info.phase === FIGHTING) {
      const before = units;
      blood.bh_step(game, STEP);
      owed -= STEP;
      units = readUnits();
      addShots(before);
      info = readInfo();
    }
    refresh();
    if (info.phase !== FIGHTING) { owed = 0; finish(); }
  }
  if (info.phase === FIGHTING) {
    trialHere();
    say(`Also simulating this battle in the background: ${trials.done} of ${TRIALS} done`);
  }
  controls.update();
  drawUnits(dt * (info.phase === FIGHTING ? speed : 1));
  drawLabels();
  renderer.render(scene, camera);
});
refreshCards();
pick(0);
greet();
