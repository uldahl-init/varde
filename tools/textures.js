// Background patterns for the skins (build 109, 0.36.0). Not part of the app; run by hand after changing a pattern:
//   node tools/textures.js            → rewrites the block between /* TEXTURES … */ and /* end of TEXTURES */ in index.html
//   node tools/textures.js --check    → exits 1 if the block differs from what this script writes (the smoke test runs it)
// Each pattern is a small SVG written into the styles as a data: address (nothing loaded from outside, works offline).
// Four per skin: page and header, light and dark mode. Shown only with body.pattern (the switch «Mønster i bakgrunnen»,
// off by default), never in Nattlys (body.night) and never with true black (body.black in dark mode).
// Fjell's lines are the tops of LAND_RIDGES (the Rondeslottet landscape in Notater and Innstillinger), read from index.html.
// Strength: thin lines at most 22 % opacity, areas at most 12 %; weaker in dark mode. Motifs for Fjell, Sommereng and
// Snø: Svein Atle, 25 Nov 2026.
'use strict';
const fs = require('fs'), path = require('path');
const FILE = path.join(__dirname, '..', 'index.html');
const html = fs.readFileSync(FILE, 'utf8');

// the ridge tops as points, thinned (Douglas–Peucker, 1.5 units: about half a pixel on a phone) and rounded to whole units
const simplify = (pts, tol) => {
  if (pts.length < 3) return pts;
  const [a, b] = [pts[0], pts[pts.length - 1]], dx = b[0] - a[0], dy = b[1] - a[1], len = Math.hypot(dx, dy) || 1;
  let k = 0, m = 0;
  for (let i = 1; i < pts.length - 1; i++){ const d = Math.abs(dy * pts[i][0] - dx * pts[i][1] + b[0] * a[1] - b[1] * a[0]) / len; if (d > m){ m = d; k = i; } }
  return m <= tol ? [a, b] : simplify(pts.slice(0, k + 1), tol).slice(0, -1).concat(simplify(pts.slice(k), tol));
};
const ridges = JSON.parse(html.match(/const LAND_RIDGES = (\[[^\]]*\]);/)[1]).map(d => {
  const pts = d.replace(/ L1037\.7,1040 L-13\.7,1040Z$/, '').replace(/^M/, '').trim().split(/\s+/).map(q => q.split(',').map(Number));
  return 'M' + simplify(pts, 1.5).map(([x, y]) => `${Math.round(x)},${Math.round(y)}`).join(' ');
});
const f1 = v => Math.round(v).toString();   // whole units: the motifs are drawn at about one pixel per unit
const f3 = v => (Math.round(v * 1000) / 1000).toString();
const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
const url = svg => 'url("data:image/svg+xml,' + encodeURIComponent(svg).replace(/%20/g, ' ').replace(/%3D/g, '=').replace(/%3A/g, ':')
  .replace(/%2F/g, '/').replace(/%2C/g, ',').replace(/'/g, "'") + '")';
const W = '#FFFFFF';

// fractal noise in one colour; alpha = am · noise + ab
function noise(w, bf, oct, seed, col, am, ab){
  const [r, g, b] = rgb(col);
  return `<svg xmlns='http://www.w3.org/2000/svg' width='${w}' height='${w}'><filter id='f' x='0' y='0' width='100%' height='100%'>`
    + `<feTurbulence type='fractalNoise' baseFrequency='${bf}' numOctaves='${oct}' seed='${seed}' stitchTiles='stitch'/>`
    + `<feColorMatrix values='0 0 0 0 ${f3(r)} 0 0 0 0 ${f3(g)} 0 0 0 0 ${f3(b)} ${am} 0 0 0 ${ab}'/></filter>`
    + `<rect width='100%' height='100%' filter='url(#f)'/></svg>`;
}
const grain = (col, am, ab, bf) => noise(180, bf, 3, 0, col, am, ab);
// Fjell: the ridge tops, stacked; the picture is stretched to the page width and repeated downwards
function fjell(col, a){
  const g = [0, 2, 3, 4, 5].map(i => `<path d='${ridges[i]}' fill='none' stroke='${col}' stroke-opacity='${a}' stroke-width='2.6' stroke-linejoin='round'/>`).join('');
  return `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 360 1024 480' width='1024' height='480'>${g}</svg>`;
}
// Snø: small six-armed crystals with a pair of side branches on each arm
function crystal(cx, cy, r, rot){
  let d = '';
  for (let k = 0; k < 6; k++){
    const a = (rot + 60 * k) * Math.PI / 180;
    d += `M${f1(cx)},${f1(cy)}L${f1(cx + r * Math.cos(a))},${f1(cy + r * Math.sin(a))}`;
    for (const s of [-1, 1]){
      const bx = cx + .55 * r * Math.cos(a), by = cy + .55 * r * Math.sin(a), b = a + s * Math.PI / 4;
      d += `M${f1(bx)},${f1(by)}L${f1(bx + .32 * r * Math.cos(b))},${f1(by + .32 * r * Math.sin(b))}`;
    }
  }
  return d;
}
const CRYSTALS = [[40, 50, 9, 0], [170, 30, 6, 20], [120, 130, 11, 10], [215, 190, 7, 35], [55, 205, 8, 15], [240, 90, 5, 0]].map(c => crystal(...c)).join('');
const sno = (col, a) => `<svg xmlns='http://www.w3.org/2000/svg' width='260' height='240'><path d='${CRYSTALS}' fill='none' stroke='${col}' stroke-opacity='${a}' stroke-width='1.1' stroke-linecap='round'/></svg>`;
// Sommereng: dandelion clocks (seed lines with a dot at the end, and a stem) and tufts of grass
function dandelion(cx, cy, r, stem){
  let d = `M${cx},${cy + 2}Q${cx - 4},${f1(cy + stem * .5)} ${cx + 2},${cy + stem}`, dots = '';
  for (let k = 0; k < 18; k++){
    const a = k * 20 * Math.PI / 180, x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
    d += `M${f1(cx + 2.2 * Math.cos(a))},${f1(cy + 2.2 * Math.sin(a))}L${f1(x)},${f1(y)}`;
    dots += `M${f1(x)},${f1(y)}h0`;   // a dot: a zero-length line with a round cap
  }
  return [d, dots];
}
const grass = (x, y, h) => [[0, -6, 1], [4, 3, .8], [7, 9, .65], [-3, -11, .55]]
  .map(([dx, bend, f]) => `M${x + dx},${y}Q${f1(x + dx + bend * .4)},${f1(y - h * f * .6)} ${x + dx + bend},${f1(y - h * f)}`).join('');
const [D1, C1] = dandelion(70, 70, 16, 60), [D2, C2] = dandelion(230, 180, 11, 45);
const GRASS = grass(150, 140, 40) + grass(30, 300, 32) + grass(270, 300, 26);
const eng = (col, a) => `<svg xmlns='http://www.w3.org/2000/svg' width='320' height='320'><g fill='none' stroke='${col}' stroke-opacity='${a}' stroke-width='1.2' stroke-linecap='round'><path d='${D1}${D2}${GRASS}'/></g>`
  + `<path d='${C1}${C2}' stroke='${col}' stroke-opacity='${f3(+a + .03)}' stroke-width='2.2' stroke-linecap='round'/></svg>`;


// ---------- build 170 (0.69.0): three new still patterns, drawn the same on every run (a seeded random sequence) ----------
// A seeded random sequence (mulberry32), restarted for each pattern, so the block never changes unless a recipe does.
let rs = 1;
const seed = n => { rs = n >>> 0; };
const rnd = (a, b) => { rs = (rs + 0x6D2B79F5) >>> 0; let t = rs; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return a + ((t ^ t >>> 14) >>> 0) / 4294967296 * (b - a); };
const c1 = v => { const r = (Math.round(v * 10) / 10).toString(); return r.replace(/^(-?)0\./, '$1.'); };   // one decimal, no leading zero
// a polyline as one move and relative steps (much shorter than absolute points)
const pts2d = pts => `M${c1(pts[0][0])},${c1(pts[0][1])}l` + pts.slice(1).map((q, i) => `${c1(q[0] - pts[i][0])},${c1(q[1] - pts[i][1])}`).join(' ');
// copies of a shape on the far side of each edge it crosses, so the tile repeats without seams
const wrapCopies = (bx0, by0, bx1, by1, T) => {
  const out = [[0, 0]];
  for (const ox of [-T, 0, T]) for (const oy of [-T, 0, T]){
    if (!ox && !oy) continue;
    if (bx1 + ox >= 0 && bx0 + ox <= T && by1 + oy >= 0 && by0 + oy <= T) out.push([ox, oy]);
  }
  return out;
};
const shift = (d, ox, oy) => (!ox && !oy) ? d : `<g transform='translate(${ox} ${oy})'>${d}</g>`;

// Lett bris: the wind (Svein Atle, 14 Dec). Short thin streaks in broad currents with slow bends, two swirls and calm
// patches, periodic in T. The same field drives the moving streaks in the app (pmField), so pattern and motion agree.
function windField(x, y, T){
  const wrap = d => { d %= T; if (d > T / 2) d -= T; if (d < -T / 2) d += T; return d; }, p = 2 * Math.PI / T;
  let vx = 1 + .35 * Math.sin(p * y * 2 + 1.3), vy = -.18 + .45 * Math.sin(p * x + p * y + .4);
  for (const [cx, cy, s, r] of [[.3, .35, 1.5, .16], [.75, .78, -1.2, .13]]){
    const dx = wrap(x - cx * T), dy = wrap(y - cy * T), rr = Math.hypot(dx, dy) + 1e-3, k = s * Math.exp(-(rr * rr) / ((r * T) ** 2));
    vx += -dy / rr * k; vy += dx / rr * k;
  }
  let calm = 1;
  for (const [cx, cy, r] of [[.6, .25, .14], [.15, .8, .12]]){ const dx = wrap(x - cx * T), dy = wrap(y - cy * T); calm -= .85 * Math.exp(-(dx * dx + dy * dy) / ((r * T) ** 2)); }
  const m = Math.hypot(vx, vy) || 1;
  return [vx / m, vy / m, Math.max(.05, Math.min(1, m * .6)) * calm];
}
function wind(col, a){
  seed(170); const T = 420, lv = [[], [], [], []];
  for (let i = 0; i < 100; i++){
    let x = rnd(0, T), y = rnd(0, T), mag = 0; const pts = [[x, y]], n = Math.round(rnd(10, 16));
    for (let k = 0; k < n; k++){ const [ux, uy, m] = windField(x, y, T); mag += m; x += ux * 3; y += uy * 3; pts.push([x, y]); }
    mag /= n; if (mag < .12) continue;
    const xs = pts.map(q => q[0]), ys = pts.map(q => q[1]), g = lv[Math.min(3, Math.floor(Math.min(1, mag * 1.3) * 4))];
    // a relative path moves with its first point, so each copy across an edge only needs a new start
    for (const [ox, oy] of wrapCopies(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), T)) g.push(pts2d(pts.map(([px, py]) => [px + ox, py + oy])));
  }
  return `<svg xmlns='http://www.w3.org/2000/svg' width='${T}' height='${T}'><g fill='none' stroke='${col}' stroke-width='1' stroke-linecap='round'>`
    + lv.map((g, i) => g.length ? `<path stroke-opacity='${f3(a * (i + 1) / 4)}' d='${g.join('')}'/>` : '').join('') + `</g></svg>`;
}

// Berg: banded gneiss (Svein Atle, 14 Dec), wavy parallel mineral bands that swell, pinch and fold, drawn as broken
// grainy strokes, laid over the stone grain. Periodic in T both ways.
function gneiss(col, a){
  seed(171); const T = 420, p = 2 * Math.PI / T, ph = [rnd(0, 6), rnd(0, 6), rnd(0, 6), rnd(0, 6)], out = [];
  const f = (x, c) => 26 * Math.sin(p * x + ph[0]) + 11 * Math.sin(2 * p * x + ph[1] + p * c) + 8.4 * Math.sin(p * c + ph[2]) * Math.sin(3 * p * x + ph[3]);
  let c = 0;
  while (c < T){
    const w = rnd(.5, 2.2), op = a * rnd(.35, 1), dash = Array.from({length: 6}, () => f1(rnd(1, 9))).join(' '), pts = [];
    for (let x = -14; x <= T + 14; x += 14) pts.push([x, c + f(x, c)]);
    const ys = pts.map(q => q[1]), d = `<path d='${pts2d(pts)}' stroke-width='${f3(w)}' stroke-opacity='${f3(op)}' stroke-dasharray='${dash}'/>`;
    for (const oy of [-T, 0, T]) if (Math.max(...ys) + oy >= 0 && Math.min(...ys) + oy <= T) out.push(shift(d, 0, oy));
    c += rnd(5, 15) * (rnd(0, 1) < .12 ? 3 : 1);
  }
  return `<svg xmlns='http://www.w3.org/2000/svg' width='${T}' height='${T}'><g fill='none' stroke='${col}' stroke-linecap='round'>${out.join('')}</g></svg>`;
}

// Mose: a forest floor, as untidy as the real one (Svein Atle, 14 Dec, from his forest pictures): moss cushions of very
// different sizes as fine stipple, lighter on the upper side; a few fern fronds; small three-lobed leaves in groups;
// needles and twigs every which way; a tuft of grass. Periodic in T.
function forest(colMat, aMat, colTip, aTip){
  seed(172); const T = 400, lines = [[], []];
  // copies across an edge move only the absolute points (M and L); everything else in these paths is relative
  const moveD = (d, ox, oy) => (!ox && !oy) ? d : d.replace(/([ML])(-?[\d.]+),(-?[\d.]+)/g, (m, c, x, y) => `${c}${c1(+x + ox)},${c1(+y + oy)}`);
  const put = (list, d, x0, y0, x1, y1) => { for (const [ox, oy] of wrapCopies(x0, y0, x1, y1, T)) list.push(moveD(d, ox, oy)); };
  // moss cushions: fine stipple from three small dot tiles (svg patterns, turned differently), each cushion fading
  // out towards its edge through a soft mask, with brighter dots on its upper side; tiny to large, every which way
  const defs = [], cush = [];
  for (let k = 0; k < 3; k++){
    const dm = [], dt = [];
    for (let j = 0; j < 14; j++) dm.push(`M${f1(rnd(0, 22))},${f1(rnd(0, 22))}h0`);
    for (let j = 0; j < 9; j++) dt.push(`M${f1(rnd(0, 22))},${f1(rnd(0, 22))}h0`);
    const tr = `patternTransform='rotate(${Math.round(rnd(0, 90))})'`;
    defs.push(`<pattern id='m${k}' width='22' height='22' patternUnits='userSpaceOnUse' ${tr}><path d='${dm.join('')}' stroke='${colMat}' stroke-opacity='${f3(aMat * 3)}' stroke-width='1.7' stroke-linecap='round'/></pattern>`);
    defs.push(`<pattern id='t${k}' width='22' height='22' patternUnits='userSpaceOnUse' ${tr}><path d='${dt.join('')}' stroke='${colTip}' stroke-opacity='${f3(aTip * 1.8)}' stroke-width='1.8' stroke-linecap='round'/></pattern>`);
  }
  defs.push(`<radialGradient id='fd'><stop offset='0' stop-color='#fff'/><stop offset='.55' stop-color='#fff' stop-opacity='.8'/><stop offset='1' stop-color='#fff' stop-opacity='0'/></radialGradient>`);
  defs.push(`<radialGradient id='fu' cy='.22' r='.6'><stop offset='0' stop-color='#fff'/><stop offset='1' stop-color='#fff' stop-opacity='0'/></radialGradient>`);
  for (let i = 0; i < 16; i++){
    const r = Math.exp(rnd(Math.log(12), Math.log(62))), cx = rnd(0, T), cy = rnd(0, T), ry = r * rnd(.65, 1), rot = Math.round(rnd(-40, 40)), k = i % 3;
    const e = `cx='${f1(cx)}' cy='${f1(cy)}' rx='${f1(r)}' ry='${f1(ry)}' transform='rotate(${rot} ${f1(cx)} ${f1(cy)})'`;
    defs.push(`<mask id='a${i}'><ellipse ${e} fill='url(#fd)'/></mask><mask id='b${i}'><ellipse ${e} fill='url(#fu)'/></mask>`);
    const shape = `<ellipse ${e} fill='url(#m${k})' mask='url(#a${i})'/><ellipse ${e} fill='url(#t${k})' mask='url(#b${i})'/>`;
    for (const [ox, oy] of wrapCopies(cx - r, cy - r, cx + r, cy + r, T)) cush.push(shift(shape, ox, oy));
  }
  for (let i = 0; i < 3; i++){
    const x0 = rnd(0, T), y0 = rnd(0, T), L = rnd(48, 82), bend = rnd(-.012, .012), n = Math.round(L / 4);
    let x = x0, y = y0, a = rnd(0, Math.PI * 2), d1 = `M${f1(x)},${f1(y)}`, d2 = '';
    for (let k = 1; k <= n; k++){
      x += Math.cos(a) * 4; y += Math.sin(a) * 4; a += bend * 4; d1 += `L${f1(x)},${f1(y)}`;
      const f = k / n, ll = Math.sin(Math.PI * Math.min(1, f * 1.15)) * rnd(6, 10) * (1 - f * .3);
      for (const sd of [-1, 1]){ const b = a + sd * 1.05, leaf = `M${f1(x)},${f1(y)}l${f1(Math.cos(b) * ll)},${f1(Math.sin(b) * ll)}`; if (f > .7) d2 += leaf; else d1 += leaf + `M${f1(x)},${f1(y)}`; }
    }
    put(lines[0], d1, x0 - L - 12, y0 - L - 12, x0 + L + 12, y0 + L + 12); put(lines[1], d2, x0 - L - 12, y0 - L - 12, x0 + L + 12, y0 + L + 12);
  }
  for (let g = 0; g < 5; g++){
    const gx = rnd(0, T), gy = rnd(0, T); let d = '';
    for (let k = 0, n = Math.round(rnd(2, 5)); k < n; k++){
      const x = gx + rnd(-14, 14), y = gy + rnd(-12, 12), s = rnd(3, 5.5), r0 = rnd(0, 120);
      for (let j = 0; j < 3; j++){ const t = (r0 + j * 120) * Math.PI / 180, cx = x + Math.cos(t) * s, cy = y + Math.sin(t) * s; d += `M${f1(cx - s)},${f1(cy)}a${f1(s)},${f1(s)} 0 1 0 ${f1(2 * s)},0a${f1(s)},${f1(s)} 0 1 0 ${f1(-2 * s)},0`; }
    }
    put(lines[0], d, gx - 26, gy - 26, gx + 26, gy + 26);
  }
  for (let i = 0; i < 46; i++){
    const x = rnd(0, T), y = rnd(0, T), l = i < 6 ? rnd(22, 40) : rnd(5, 14), a = rnd(0, Math.PI * 2);
    let d = `M${f1(x)},${f1(y)}l${f1(Math.cos(a) * l)},${f1(Math.sin(a) * l)}`;
    if (i < 6){ const t = rnd(.4, .7), b = a + rnd(.4, .8) * (rnd(0, 1) < .5 ? -1 : 1), l2 = l * rnd(.3, .5); d += `M${f1(x + Math.cos(a) * l * t)},${f1(y + Math.sin(a) * l * t)}l${f1(Math.cos(b) * l2)},${f1(Math.sin(b) * l2)}`; }
    put(lines[0], d, x - l, y - l, x + l, y + l);
  }
  for (let i = 0; i < 3; i++){
    const x = rnd(0, T), y = rnd(0, T); let d = '';
    for (let k = 0; k < 6; k++){ const h = rnd(10, 22), bd = rnd(-7, 7), dx = rnd(-4, 4); d += `M${f1(x + dx)},${f1(y)}q${f1(bd * .4)},${f1(-h * .6)} ${f1(bd)},${f1(-h)}`; }
    put(lines[0], d, x - 26, y - 26, x + 26, y + 26);
  }
  return `<svg xmlns='http://www.w3.org/2000/svg' width='${T}' height='${T}'><defs>${defs.join('')}</defs><g stroke-linecap='round'>${cush.join('')}</g><g fill='none' stroke-linecap='round' stroke-linejoin='round'>`
    + `<path stroke='${colMat}' stroke-opacity='${aMat}' stroke-width='1' d='${lines[0].join('')}'/><path stroke='${colTip}' stroke-opacity='${aTip}' stroke-width='1' d='${lines[1].join('')}'/></g></svg>`;
}

// Kept, unused, as references (build 170): Mose's camouflage noise and Lett bris' wave streaks before 0.69.0
// (Svein Atle, 13 Dec: in case the new Mose does not work, and for a later look at Fjord).
const REFERENCE = {
  mose: [forest('#3D4F2E', .14, '#7F9A2E', .3), forest(W, .07, '#E6F0B0', .17), forest('#A9BD8A', .08, '#D9E6A0', .16), forest(W, .05, '#E6F0B0', .11)],   // build 170
  bris: [noise(400, '.0025 .06', 2, 5, '#2E6FA3', '.38', '-.18'), noise(400, '.0025 .06', 2, 5, '#17324A', '.3', '-.14'), noise(400, '.0025 .06', 2, 5, '#74B4EA', '.2', '-.095'), noise(400, '.0025 .06', 2, 5, W, '.18', '-.085')]
};
void REFERENCE;

// [page light, header light, page dark, header dark]
const T = {
  fjell: [fjell('#1D2B2A', '.09'), fjell(W, '.13'), fjell('#E3EAE6', '.07'), fjell(W, '.09')],
  mose: [forest('#3D4F2E', .14, '#7F9A2E', .3), forest(W, .07, '#E6F0B0', .17), forest('#A9BD8A', .08, '#D9E6A0', .16), forest(W, .05, '#E6F0B0', .11)],   // build 170
  fjord: [noise(400, '.003 .11', 2, 2, '#1D3A4F', '.5', '-.22'), noise(400, '.003 .11', 2, 2, W, '.45', '-.2'), noise(400, '.003 .11', 2, 2, '#7FB6C6', '.25', '-.11'), noise(400, '.003 .11', 2, 2, W, '.25', '-.11')],
  eng: [eng('#6B4A73', '.17'), eng(W, '.2'), eng('#F0E8F0', '.1'), eng(W, '.12')],
  berg: [[gneiss('#1E1F21', .1), grain('#000000', '.55', '-.18', '.85')], [gneiss(W, .07), grain('#000000', '.55', '-.18', '.85')], [gneiss('#E4E2DD', .07), grain(W, '.4', '-.14', '.85')], [gneiss(W, .06), grain(W, '.4', '-.14', '.85')]],   // build 170: gneiss bands over the grain
  bris: [wind('#2E6FA3', .26), wind('#17324A', .2), wind('#74B4EA', .2), wind(W, .14)],   // build 170: the wind
  sno: [sno('#5E7BA6', '.22'), sno('#5E7BA6', '.22'), sno('#EDEDF0', '.12'), sno(W, '.12')],
  sand: [grain('#6B5230', '.5', '-.2', '1.4'), grain('#6B5230', '.5', '-.2', '1.4'), grain('#FFEBC7', '.38', '-.15', '1.4'), grain('#FFEBC7', '.38', '-.15', '1.4')]
};
const SIZE = {fjell: ';background-size:100% auto;background-repeat:repeat-y'};
// build 170: an entry may be a list of pictures, laid over each other (the first on top)
const urls = v => Array.isArray(v) ? v.map(url).join(',') : url(v);

const L = (k, h) => `body.pattern:not(.night)[data-skin="${k}"]${h ? ' header.top' : ''}`;
const D = (pre, k, h) => `${pre} body.pattern:not(.night):not(.black)[data-skin="${k}"]${h ? ' header.top' : ''}`;
let out = '';
for (const [k, [pl, hl, pd, hd]] of Object.entries(T)){
  const sz = SIZE[k] || '';
  out += `${L(k, 0)}{background-image:${urls(pl)}${sz}}\n${L(k, 1)}{background-image:${urls(hl)}${sz}}\n`;
  // build 170: each dark picture written once, as a custom property both dark rules use (it was written twice)
  out += `:root{--tx-${k}-pd:${urls(pd)};--tx-${k}-hd:${urls(hd)}}\n`;
  out += `@media (prefers-color-scheme: dark){${D(':root:not([data-theme="light"])', k, 0)}{background-image:var(--tx-${k}-pd)}${D(':root:not([data-theme="light"])', k, 1)}{background-image:var(--tx-${k}-hd)}}\n`;
  out += `${D(':root[data-theme="dark"]', k, 0)}{background-image:var(--tx-${k}-pd)}${D(':root[data-theme="dark"]', k, 1)}{background-image:var(--tx-${k}-hd)}\n`;
}
// true black in dark mode: no pattern (the light-mode rules above would otherwise still apply there)
out += `@media (prefers-color-scheme: dark){:root:not([data-theme="light"]) body.pattern.black,:root:not([data-theme="light"]) body.pattern.black header.top{background-image:none}}\n`;
out += `:root[data-theme="dark"] body.pattern.black,:root[data-theme="dark"] body.pattern.black header.top{background-image:none}\n`;

const START = '/* TEXTURES: written by tools/textures.js; do not edit by hand. */\n', END = '/* end of TEXTURES */';
const i = html.indexOf(START), j = html.indexOf(END);
if (i < 0 || j < i){ console.error('markers not found in index.html'); process.exit(2); }
const next = html.slice(0, i + START.length) + out + html.slice(j);
if (process.argv.includes('--check')){
  if (next !== html){ console.error('the TEXTURES block is out of date: run node tools/textures.js'); process.exit(1); }
  console.log('TEXTURES block up to date');
} else {
  fs.writeFileSync(FILE, next);
  console.log(`TEXTURES block written: ${Object.keys(T).length} skins, ${out.length} characters`);
}
