// Draws the game and passes clicks to it. Every rule (prices, placement, fighting, who wins)
// lives in the Blood code compiled into game-wasm.js.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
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
  { name: 'Ogre', color: 0x6b0f2b },
];
const REASONS = {
  [-3]: 'Place squads on your half of the field.',
  [-4]: 'Too close to another squad.',
  [-5]: 'Not enough coins for that squad.',
};

// ---- The Blood module ----
const bytes = Uint8Array.from(atob(wasmText), c => c.charCodeAt(0));
const { instance } = await WebAssembly.instantiate(bytes, {});
const blood = instance.exports;
blood.__wasm_call_ctors?.();
const bufLen = MAX_UNITS * FIELDS;
const buf = blood.blood_alloc(bufLen * 4, 16) >>> 0;
// Memory can grow and move, so make a fresh view for every read.
const floats = n => new Float32Array(blood.memory.buffer, buf, n);

const game = blood.bh_new(BigInt(Math.floor(Math.random() * 2 ** 31)));
const readInfo = () => {
  blood.bh_info(game, buf, 6);
  const [phase, round, money, budget, ours, theirs] = floats(6);
  return { phase, round, money, budget, ours, theirs };
};
const readUnits = () => { const n = blood.bh_units(game, buf, bufLen); return floats(n * FIELDS).slice(); };
const readSquads = () => {
  const n = blood.bh_squads(game, buf, bufLen), f = floats(n * 5);
  return Array.from({ length: n }, (_, i) => ({ id: f[i * 5], kind: f[i * 5 + 1], x: f[i * 5 + 2], z: f[i * 5 + 3], price: f[i * 5 + 4] }));
};
KINDS.forEach((k, i) => {
  blood.bh_type(i, buf, 7);
  const [price, hp, damage, rate, range, speed, size] = floats(7);
  Object.assign(k, { price, hp, damage, rate, range, speed, size });
});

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

// ---- Unit models: a few simple shapes merged per type, facing +z, body radius 1 ----
const part = (geo, shade, x, y, z, rx = 0, rz = 0) => {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.rotateX(rx); g.rotateZ(rz); g.translate(x, y, z);
  const c = new Float32Array(g.attributes.position.count * 3).fill(shade);
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  return g;
};
const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const ball = r => new THREE.IcosahedronGeometry(r, 1);
const cone = (r, h) => new THREE.ConeGeometry(r, h, 6);
const legs = (w = 0.36) => [part(box(w, 0.9, w), 0.45, -0.38, 0.45, 0), part(box(w, 0.9, w), 0.45, 0.38, 0.45, 0)];
const MODELS = [
  // Grunt: sword and shield.
  [...legs(), part(box(1.3, 1.3, 0.8), 1, 0, 1.5, 0), part(ball(0.48), 1.5, 0, 2.6, 0), part(box(0.14, 0.2, 1.7), 2, 0.85, 1.5, 0.9), part(box(0.9, 1.1, 0.16), 0.6, -0.6, 1.5, 0.6)],
  // Runner: leaning, two blades.
  [...legs(0.28), part(box(0.9, 1.4, 0.7), 1, 0, 1.5, 0.2, 0.35), part(ball(0.44), 1.5, 0, 2.5, 0.5), part(cone(0.16, 1.4), 2, 0.7, 1.3, 0.9, 1.57), part(cone(0.16, 1.4), 2, -0.7, 1.3, 0.9, 1.57)],
  // Brute: wide, with a club.
  [...legs(0.5), part(box(1.4, 1.4, 0.9), 1, 0, 1.6, 0), part(ball(0.4), 1.7, 0, 2.6, 0.1), part(box(0.24, 0.24, 1), 0.5, 0.85, 1.7, 0.5), part(ball(0.36), 0.35, 0.85, 1.7, 1)],
  // Archer: hood and bow.
  [...legs(0.28), part(box(0.9, 1.3, 0.6), 1, 0, 1.5, 0), part(cone(0.6, 1.1), 0.7, 0, 2.8, 0), part(new THREE.TorusGeometry(0.9, 0.08, 4, 10, Math.PI), 0.4, 0, 1.6, 0.9, 0, -Math.PI / 2)],
  // Raider: horns and an axe.
  [...legs(), part(box(1.3, 1.3, 0.8), 1, 0, 1.5, 0), part(ball(0.48), 0.6, 0, 2.6, 0), part(cone(0.15, 0.7), 2.2, -0.45, 3, 0, 0, 0.5), part(cone(0.15, 0.7), 2.2, 0.45, 3, 0, 0, -0.5), part(box(0.14, 0.7, 1.5), 1.8, 0.85, 1.6, 0.8)],
  // Spitter: hunched, big head.
  [...legs(0.3), part(box(0.9, 0.9, 1), 1, 0, 1.3, 0), part(ball(0.75), 1.2, 0, 2.2, 0.5), part(cone(0.3, 0.7), 0.4, 0, 2.1, 1.3, 1.57)],
  // Ogre: horned giant.
  [...legs(0.55), part(box(1.9, 1.7, 1.3), 1, 0, 1.7, 0), part(ball(0.5), 0.7, 0, 2.8, 0.3), part(cone(0.2, 1), 2.2, -0.6, 3.2, 0.3, 0, 0.7), part(cone(0.2, 1), 2.2, 0.6, 3.2, 0.3, 0, -0.7), part(box(0.5, 0.5, 2), 0.4, 1.2, 1.7, 1.1)],
];
const meshes = MODELS.map(parts => {
  const m = new THREE.InstancedMesh(mergeGeometries(parts), new THREE.MeshLambertMaterial({ vertexColors: true, flatShading: true }), MAX_UNITS);
  m.setColorAt(0, new THREE.Color());
  m.castShadow = true;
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

const ghost = new THREE.Mesh(new THREE.PlaneGeometry(7.2, 5.6), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.5, depthWrite: false }));
ghost.rotation.x = -Math.PI / 2;
ghost.visible = false;
scene.add(ghost);

// ---- Drawing the units ----
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
let units = readUnits(), looks = [], arrows = [];
const resetLooks = () => { looks = []; arrows = []; };
const dummy = new THREE.Object3D(), tint = new THREE.Color(), a = new THREE.Vector3(), b = new THREE.Vector3();

function drawUnits(dt) {
  const counts = new Array(KINDS.length).fill(0), n = units.length / FIELDS;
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
    const mesh = meshes[kind], k = counts[kind]++;
    mesh.setMatrixAt(k, dummy.matrix);
    // Wounded units darken.
    mesh.setColorAt(k, tint.set(KINDS[kind].color).multiplyScalar(0.35 + 0.65 * health));
  }
  meshes.forEach((m, k) => {
    m.count = counts[k];
    m.instanceMatrix.needsUpdate = true;
    m.instanceColor.needsUpdate = true;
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

// A ranged unit whose cooldown just restarted has fired: show it.
function addShots(before) {
  for (let o = 0; o < units.length; o += FIELDS) {
    const kind = units[o + 4];
    if (KINDS[kind].range < 3 || units[o + 7] >= before[o + 7] || units[o + 2] <= 0) continue;
    const t = units[o + 6] * FIELDS, d = Math.hypot(units[t] - units[o], units[t + 1] - units[o + 1]);
    arrows.push({ x0: units[o], z0: units[o + 1], x1: units[t], z1: units[t + 1], t: 0, rate: 30 / Math.max(d, 3), arc: d * 0.15, color: units[o + 3] ? 0xff8a3a : 0xfff6dc });
  }
}

// ---- Interface ----
let info = readInfo(), picked = 0, speed = 1, pointer = null;
const best = key => Math.max(...KINDS.slice(0, 4).map(key));
const bars = [['Health', k => k.hp], ['Damage', k => k.damage * k.rate], ['Range', k => k.range], ['Speed', k => k.speed]];
KINDS.slice(0, 4).forEach((k, i) => {
  const el = document.createElement('button');
  el.className = 'unit';
  el.setAttribute('role', 'radio');
  el.innerHTML = `<div class="top"><i style="background:#${k.color.toString(16).padStart(6, '0')}"></i><b>${k.name}s</b><span class="price">${k.price}</span></div><dl>${bars.map(([label, f]) => `<dt>${label}</dt><dd><span style="width:${Math.max(4, f(k) / best(f) * 100)}%"></span></dd>`).join('')}</dl>`;
  el.addEventListener('click', () => pick(i));
  $('roster').append(el);
});
const say = text => { $('message').textContent = text; };
const HINT = 'Pick a unit, then click your half to place a squad of 20. Click a squad to take it back.';

function refresh() {
  info = readInfo();
  $('round').textContent = `Round ${info.round}`;
  $('ours').textContent = info.ours;
  $('theirs').textContent = info.theirs;
  $('coins').textContent = info.money;
  const placing = info.phase === PLACING;
  $('start').hidden = !placing;
  $('start').disabled = info.ours === 0;
  $('speed').hidden = placing;
  [...$('roster').children].forEach((el, i) => {
    el.disabled = !placing || KINDS[i].price > info.money;
    el.setAttribute('aria-checked', i === picked);
  });
}
function pick(i) { picked = i; refresh(); showGhost(); }

function start() {
  if (!blood.bh_start(game)) return;
  ghost.visible = false;
  say('');
  refresh();
}
function next() {
  if (!blood.bh_next(game)) return;
  $('result').hidden = true;
  resetLooks();
  units = readUnits();
  refresh();
  say(HINT);
}
function finish() {
  const won = info.phase === WON;
  $('verdict').textContent = won ? 'Victory' : info.phase === LOST ? 'Defeat' : 'Nobody left';
  $('summary').textContent = won ? `${info.ours} of your units survived round ${info.round}.`
    : info.phase === LOST ? `${info.theirs} enemies survived. The same wave is waiting for you.`
    : 'Both sides fell at once. The same wave is waiting for you.';
  $('next').textContent = won ? `Go to round ${info.round + 1}` : 'Try again';
  $('result').hidden = false;
  $('next').focus({ preventScroll: true });
}
$('start').addEventListener('click', start);
$('next').addEventListener('click', next);
$('speed').addEventListener('click', () => { speed = speed === 4 ? 1 : speed * 2; $('speed').textContent = `Speed ${speed}×`; });
addEventListener('keydown', e => {
  if (e.key >= '1' && e.key <= '4' && !$('roster').children[e.key - 1].disabled) pick(e.key - 1);
});

// ---- Placing: a click places or removes, a drag turns the camera ----
const ray = new THREE.Raycaster(), ground = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), hit = new THREE.Vector3();
function fieldPoint(e) {
  const r = canvas.getBoundingClientRect();
  ray.setFromCamera({ x: (e.clientX - r.left) / r.width * 2 - 1, y: 1 - (e.clientY - r.top) / r.height * 2 }, camera);
  return ray.ray.intersectPlane(ground, hit) ? { x: hit.x, z: hit.z } : null;
}
const squadAt = p => readSquads().find(s => Math.abs(s.x - p.x) < 3.6 && Math.abs(s.z - p.z) < 2.8);
function showGhost() {
  const over = info.phase === PLACING && pointer && Math.abs(pointer.x) < HALF_WIDTH && pointer.z > 0 && pointer.z < DEPTH;
  ghost.visible = !!over;
  if (!over) return;
  const s = squadAt(pointer), at = s ?? pointer;
  ghost.position.set(at.x, 0.06, at.z);
  ghost.material.color.set(s ? 0xf5b83d : blood.bh_quote(game, picked, pointer.x, pointer.z) >= 0 ? 0x2f7fd0 : 0xc0202f);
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
  if (s) {
    blood.bh_remove(game, s.id);
    say(`${KINDS[s.kind].name}s taken back for ${s.price} coins.`);
  } else {
    const id = blood.bh_place(game, picked, p.x, p.z);
    if (id < 0) return say(REASONS[id] ?? 'That squad cannot go there.');
    say(`${KINDS[picked].name}s placed.`);
  }
  resetLooks();
  units = readUnits();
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
  camera.updateProjectionMatrix();
  // Keep the player's own camera angle unless the screen was turned.
  if (wide === lastWide) return;
  lastWide = wide;
  camera.position.set(0, 44 * back, 3 + 52 * back);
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
  controls.update();
  drawUnits(dt * (info.phase === FIGHTING ? speed : 1));
  renderer.render(scene, camera);
});
pick(0);
say(HINT);
