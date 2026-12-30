// The graph in the after-round report: both sides over time, with the hidden battles as a band.
const $ = id => document.getElementById(id);
const SIDES = [{ name: 'Your units', color: '#3987e5' }, { name: 'Enemies', color: '#e66767' }];
// A sample is [seconds, our units, enemy units, our health, enemy health]. Each metric turns a
// sample into one value per side; `first` is the sample at the start of the same battle.
const METRICS = [
  { name: 'Units alive', of: s => [s[1], s[2]] },
  { name: 'Health left', of: s => [s[3], s[4]] },
  { name: 'Damage dealt', of: (s, first) => [first[4] - s[4], first[3] - s[3]] },
];
const EVERY = 0.5, LEFT = 46, RIGHT = 12, TOP = 10, BOTTOM = 26, HEIGHT = 200;
const fmt = v => Math.round(v).toLocaleString('en-US');
let metric = 0, showHidden = true, shown = [], hidden = [], at = null;

export const samples = f => Array.from({ length: f.length / 5 }, (_, i) => [...f.slice(i * 5, i * 5 + 5)]);

// A finished battle keeps its last value, so battles of different lengths can be compared.
const valueAt = (battle, i) => METRICS[metric].of(battle[Math.min(i, battle.length - 1)], battle[0]);

function niceStep(top) {
  const raw = top / 4, p = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 5, 10].map(k => k * p).find(s => s >= raw);
}

function draw() {
  const svg = $('chart'), width = svg.clientWidth;
  if (!width || !shown.length) return;
  const lines = shown.map(s => [s[0], ...METRICS[metric].of(s, shown[0])]);
  const end = shown.at(-1)[0];
  // The band stops where the shown battle stops, so both cover the same seconds.
  const band = [];
  if (showHidden && hidden.length > 4) {
    for (let i = 0; i * EVERY <= end; i++) {
      const row = [i * EVERY];
      for (const side of [0, 1]) {
        const v = hidden.map(b => valueAt(b, i)[side]).sort((x, y) => x - y);
        row.push(v[Math.floor((v.length - 1) * 0.1)], v[Math.ceil((v.length - 1) * 0.9)]);
      }
      band.push(row);
    }
  }
  const step = niceStep(Math.max(1, ...lines.flatMap(l => [l[1], l[2]]), ...band.flatMap(b => [b[2], b[4]])));
  const top = Math.ceil(Math.max(1, ...lines.flatMap(l => [l[1], l[2]]), ...band.flatMap(b => [b[2], b[4]])) / step) * step;
  const x = t => LEFT + t / end * (width - LEFT - RIGHT), y = v => TOP + (1 - v / top) * (HEIGHT - TOP - BOTTOM);
  const path = pts => pts.map(([a, b], i) => `${i ? 'L' : 'M'}${a.toFixed(1)} ${b.toFixed(1)}`).join('');
  let out = '';
  for (let v = 0; v <= top + step / 2; v += step) out += `<line class="grid" x1="${LEFT}" x2="${width - RIGHT}" y1="${y(v)}" y2="${y(v)}"/><text x="${LEFT - 8}" y="${y(v) + 4}" text-anchor="end">${fmt(v)}</text>`;
  const secs = [5, 10, 20, 30, 60, 120].find(s => end / s <= 7) ?? 300, tick = end < 5 ? 1 : secs;
  for (let t = 0; t <= end; t += tick) out += `<text x="${x(t)}" y="${HEIGHT - 6}" text-anchor="middle">${t}s</text>`;
  SIDES.forEach((s, i) => {
    if (band.length > 1) out += `<path fill="${s.color}" fill-opacity=".2" d="${path([...band.map(b => [x(b[0]), y(b[2 + i * 2])]), ...band.map(b => [x(b[0]), y(b[1 + i * 2])]).reverse()])}Z"/>`;
  });
  SIDES.forEach((s, i) => {
    const pts = lines.map(l => [x(l[0]), y(l[1 + i])]), last = pts.at(-1);
    out += `<path class="line" stroke="${s.color}" d="${path(pts)}"/><circle cx="${last[0]}" cy="${last[1]}" r="4" fill="${s.color}" stroke="#2b0a12" stroke-width="2"/>`;
  });
  const tip = $('tip');
  tip.hidden = at === null;
  if (at !== null) {
    const l = lines[at], hx = x(l[0]);
    out += `<line class="hair" x1="${hx}" x2="${hx}" y1="${TOP}" y2="${HEIGHT - BOTTOM}"/>`;
    SIDES.forEach((s, i) => { out += `<circle cx="${hx}" cy="${y(l[1 + i])}" r="4" fill="${s.color}" stroke="#2b0a12" stroke-width="2"/>`; });
    tip.innerHTML = `${l[0].toFixed(1)} seconds${SIDES.map((s, i) => `<div><i style="background:${s.color}"></i><b>${fmt(l[1 + i])}</b> ${s.name}</div>`).join('')}`;
    tip.style.left = `${hx > width / 2 ? hx - tip.offsetWidth - 10 : hx + 10}px`;
  }
  svg.setAttribute('viewBox', `0 0 ${width} ${HEIGHT}`);
  svg.setAttribute('aria-label', `${METRICS[metric].name} over the battle`);
  svg.innerHTML = out;
  $('bandkey').hidden = band.length < 2;
  // The same numbers as a table, about ten rows.
  const every = Math.max(1, Math.ceil(lines.length / 10));
  $('numbers').innerHTML = `<tr><th>Time</th>${SIDES.map(s => `<th>${s.name}</th>`).join('')}</tr>${lines.filter((_, i) => i % every === 0 || i === lines.length - 1).map(l => `<tr><td>${l[0].toFixed(1)}s</td><td>${fmt(l[1])}</td><td>${fmt(l[2])}</td></tr>`).join('')}`;
}

METRICS.forEach((m, i) => {
  const el = document.createElement('button');
  el.textContent = m.name;
  el.setAttribute('role', 'radio');
  el.setAttribute('aria-checked', i === metric);
  el.addEventListener('click', () => {
    metric = i;
    [...$('metrics').querySelectorAll('[role=radio]')].forEach((b, k) => b.setAttribute('aria-checked', k === i));
    draw();
  });
  $('metrics').append(el);
});
$('band').addEventListener('change', e => { showHidden = e.target.checked; draw(); });
const svg = $('chart');
const move = i => { at = Math.max(0, Math.min(shown.length - 1, i)); draw(); };
svg.addEventListener('pointermove', e => {
  const r = svg.getBoundingClientRect(), t = (e.clientX - r.left - LEFT) / (r.width - LEFT - RIGHT) * shown.at(-1)[0];
  move(shown.reduce((best, s, i) => Math.abs(s[0] - t) < Math.abs(shown[best][0] - t) ? i : best, 0));
});
svg.addEventListener('pointerleave', () => { at = null; draw(); });
svg.addEventListener('blur', () => { at = null; draw(); });
svg.addEventListener('keydown', e => {
  const by = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (by) { e.preventDefault(); move((at ?? (by > 0 ? -1 : shown.length)) + by); }
});
const resized = new ResizeObserver(draw);
resized.observe(svg);

// Both take battles as lists of samples.
export function showChart(battle, others) {
  shown = battle;
  hidden = others;
  at = null;
  const won = others.filter(b => b.at(-1)[2] === 0 && b.at(-1)[1] > 0).length;
  $('odds').textContent = others.length ? `You won ${won} of the ${others.length} hidden battles.` : '';
  draw();
}
