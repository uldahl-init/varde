/* ---------- the pattern in motion («Bevegelse», state.patMove; see «The pattern in motion» in the notes).
   Two layers: #pfx fixed behind the page, .pfx-h inside the header (its own colours); every moving thing is made in both
   (twin) and moved only with transform and opacity, except Lett bris' wind, drawn on a canvas at 24 pictures a second.
   New shapes and places are made while a thing is invisible, so nothing repeats exactly. Still in Utemodus, Nattlys,
   Nødmodus, with true black, Spar batteri and reduced motion, and paused while the app is in the background. ---------- */
pmSyncFn = (function(){
const NS = 'http://www.w3.org/2000/svg';
const rnd = (a, b) => a + Math.random() * (b - a), pick = a => a[Math.floor(Math.random() * a.length)];
const page = document.createElement('div'); page.id = 'pfx'; page.setAttribute('aria-hidden', 'true'); document.body.prepend(page);
const head = document.createElement('div'); head.className = 'pfx-h'; head.setAttribute('aria-hidden', 'true');
const hdr = document.querySelector('header.top'); hdr.prepend(head);
let key = '', timers = [], anims = new Set(), raf = 0, W = 0, H = 0, HH = 0, dark = false;

const frag = h => { const t = document.createElement('template'); t.innerHTML = h.trim(); return t.content.firstChild; };
const twin = (h, before) => { const a = frag(h), b = frag(h); if (before){ page.insertBefore(a, before[0]); head.insertBefore(b, before[1]); } else { page.appendChild(a); head.appendChild(b); } return [a, b]; };
const anim = (els, kf, opt) => els.map(e => { const a = e.animate(kf, opt); anims.add(a); a.addEventListener('finish', () => anims.delete(a)); a.addEventListener('cancel', () => anims.delete(a)); if (document.hidden) a.pause(); return a; });
const later = (fn, ms) => { const id = setTimeout(() => { timers = timers.filter(x => x !== id); fn(); }, ms); timers.push(id); };
const place = (els, x, y) => els.forEach(e => { e.style.transform = `translate(${x}px,${y}px)`; });
function stop(){
  timers.forEach(clearTimeout); timers = [];
  anims.forEach(a => { try { a.cancel(); } catch(e){} }); anims.clear();
  cancelAnimationFrame(raf); raf = 0;
  page.innerHTML = ''; head.innerHTML = '';
  document.body.classList.remove('pm-on', 'pm-hide');
}
document.addEventListener('visibilitychange', () => anims.forEach(a => { try { document.hidden ? a.pause() : a.play(); } catch(e){} }));

const isDark = () => !!state.saver || (themeFix() ? themeFix() === 'dark' : phoneDark());
function patternShows(){
  const b = document.body.classList;
  return b.contains('pattern') && !b.contains('night') && !(b.contains('black') && isDark());
}
function moving(){
  if (rmOn() || typeof Element.prototype.animate !== 'function') return false;
  if (skinView) return false;   // the full-screen view has its own picture
  return !!(state.patMove && state.pattern && !state.field && !document.body.classList.contains('sosopen') && patternShows());
}

/* ---------- the flow field for Lett bris: a breeze with bends, two slow swirls and calm patches. Periodic in T. ---------- */
function field(x, y, t, T){
  const wrap = d => { d %= T; if (d > T / 2) d -= T; if (d < -T / 2) d += T; return d; };
  const p = 2 * Math.PI / T;
  let vx = 1 + .35 * Math.sin(p * y * 2 + 1.3 + t * .05), vy = -.18 + .45 * Math.sin(p * x + p * y + .4 + t * .04);
  for (const [cx, cy, s, r] of [[.3, .35, 1.5, .16], [.75, .78, -1.2, .13]]){
    const dx = wrap(x - (cx * T + 20 * Math.sin(t * .03))), dy = wrap(y - (cy * T + 15 * Math.cos(t * .025))), rr = Math.hypot(dx, dy) + 1e-3;
    const k = s * Math.exp(-(rr * rr) / ((r * T) ** 2)); vx += -dy / rr * k; vy += dx / rr * k;
  }
  let calm = 1;
  for (const [cx, cy, r] of [[.6, .25, .14], [.15, .8, .12]]){ const dx = wrap(x - cx * T), dy = wrap(y - cy * T); calm -= .85 * Math.exp(-(dx * dx + dy * dy) / ((r * T) ** 2)); }
  const m = Math.hypot(vx, vy) || 1;
  return [vx / m, vy / m, Math.max(.05, Math.min(1, m * .6)) * calm];
}
const d = pts => 'M' + pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');

// the sun (light, with a small soft corona) or the moon in today's phase (dark), drawn with smooth arcs
function orb(sx, sy, sr){
  if (dark){
    const now = new Date(), south = !!(state.pos && state.pos.lat < 0);
    let ph = typeof moonIllum === 'function' ? moonIllum(now).phase : .3; ph = Math.min(.96, Math.max(.04, ph));
    const k = Math.cos(2 * Math.PI * ph), rx = Math.abs(k) * sr, crescent = k > 0, mirror = (ph >= .5) !== south;
    const dm = `M${sx},${sy - sr} A${sr},${sr} 0 0 1 ${sx},${sy + sr} A${rx.toFixed(2)},${sr} 0 0 ${crescent ? 0 : 1} ${sx},${sy - sr}Z`;
    return `<path class="pm-mn" d="${dm}"${mirror ? ` transform="matrix(-1 0 0 1 ${2 * sx} 0)"` : ''}/>`;
  }
  return `<circle class="pm-co" cx="${sx}" cy="${sy}" r="${(sr * 1.4).toFixed(1)}" style="filter:blur(${(sr * .32).toFixed(1)}px)"/><circle class="pm-su" cx="${sx}" cy="${sy}" r="${sr}"/>`;
}
/* ---------- Fjell: flying slowly towards the mountains, the sun (moon) resting still on the horizon ---------- */
let RIDGES = null;
function ridgeLib(){
  if (RIDGES) return RIDGES;
  RIDGES = (typeof LAND_RIDGES !== 'undefined' ? LAND_RIDGES : []).map(s => s.replace(/ L1037\.7,1040 L-13\.7,1040Z$/, '').replace(/^M/, '').trim().split(/\s+/).map(q => q.split(',').map(Number)).filter(p => p.length === 2 && !isNaN(p[0])));
  return RIDGES;
}
function ridgeProfile(RW, RH){
  const lib = ridgeLib(), src = pick(lib), mir = Math.random() < .5, ks = rnd(.7, 1.6), off = rnd(-.12, .12) * RW;
  const ys = src.map(p => p[1]), top = Math.min(...ys);
  let pts = src.map(([x, y]) => [mir ? 1024 - x : x, y - top]).sort((a, b) => a[0] - b[0]);
  const sx = RW / 1000, sy = sx * ks * .9;
  pts = pts.map(([x, y]) => [x * sx - 12 * sx + off, 6 + y * sy]);
  const line = d(pts), fill = line + ` L${RW + Math.abs(off) + 40},${RH} L${-Math.abs(off) - 40},${RH} Z`;
  return {line, fill, pts};
}
function startFjell(){
  document.body.classList.add('pm-hide');
  // the sun (light) or the moon in today's phase (dark) sits wholly above the horizon; the ridges are born just under it
  const sr = Math.max(11, W * .036), sx = W / 2, sy = Math.max(sr + 8, HH * .5), y0 = sy + sr + 4;
  const RW = W * 3, N = 9, zf = 6.5, zn = .62;
  twin(`<svg class="pm-sun" style="position:absolute;left:0;top:0;overflow:visible" width="1" height="1">${orb(sx, sy, sr)}</svg>`);
  // the ridges are drawn on one canvas per layer (24 pictures a second), not as large scaled SVG layers: those
  // flickered on a phone, and took the buttons above with them (too much graphics memory)
  const dpr = Math.min(2, devicePixelRatio || 1);
  const mkc = (h, el) => { const cv = document.createElement('canvas'); cv.width = Math.round(W * dpr); cv.height = Math.round(h * dpr); cv.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${h}px`; el.appendChild(cv); const g = cv.getContext('2d'); g.scale(dpr, dpr); g.lineJoin = 'round'; return g; };
  const gp = mkc(H, page), gh = mkc(HH + 4, head);
  const cp = getComputedStyle(page), ch = getComputedStyle(head), cb = getComputedStyle(document.body);
  const col = (cs, fb) => { const a = parseFloat(cs.getPropertyValue('--a')) || .11; return {ink: cs.color, a, bg: fb}; };
  const P = col(cp, cb.getPropertyValue('--bg').trim()), Hc = col(ch, cb.getPropertyValue('--hd').trim() || cb.getPropertyValue('--bg').trim());
  // perspective: scale = 1/z, and the drop below the horizon grows with the scale, so a ridge widens and rises as it comes
  const c = (H * .98 - y0) / (1 / zn);
  const fresh = (now, frac) => { const pr = ridgeProfile(RW, 1); const dur = rnd(53000, 64000); return {pts: pr.pts.filter((q, i) => i % 2 === 0 || i === pr.pts.length - 1), dur, t0: now - (frac || 0) * dur}; };
  const t0 = performance.now(), ridges = Array.from({length: N}, (_, i) => fresh(t0, (N - i - .5) / N));
  const draw = (g, k, now, list) => {
    g.clearRect(0, 0, W, H);
    for (const r of list){
      const f = r.f; if (f <= 0) continue;
      const z = zf * Math.pow(zn / zf, f), s = 1 / z, Y = y0 + c * (s - 1 / zf) - 6 * s;
      const op = f < .1 ? f / .1 : f > .8 ? Math.max(0, (1 - f) / .2) : 1;
      if (Y > (g === gh ? HH + 10 : H + 10)) continue;
      g.beginPath();
      r.pts.forEach(([px, py], i) => { const x = sx + (px - RW / 2) * s, y = Y + py * s; i ? g.lineTo(x, y) : g.moveTo(x, y); });
      const last = r.pts[r.pts.length - 1], first = r.pts[0];
      // the ridge hides what lies behind it: fill below the line in the page's own colour, then the line itself
      g.save(); g.lineTo(sx + (last[0] - RW / 2) * s + 40, H + 10); g.lineTo(sx + (first[0] - RW / 2) * s - 40, H + 10); g.closePath();
      g.globalAlpha = op; g.fillStyle = k.bg; g.fill(); g.restore();
      g.beginPath(); r.pts.forEach(([px, py], i) => { const x = sx + (px - RW / 2) * s, y = Y + py * s; i ? g.lineTo(x, y) : g.moveTo(x, y); });
      g.globalAlpha = op * k.a; g.strokeStyle = k.ink; g.lineWidth = 1.9 * s; g.stroke();
    }
    g.globalAlpha = 1;
  };
  let last = 0;
  const frame = now => {
    raf = requestAnimationFrame(frame);
    if (now - last < 41) return; last = now;
    for (let i = 0; i < ridges.length; i++){ const r = ridges[i]; r.f = (now - r.t0) / r.dur; if (r.f >= 1) ridges[i] = Object.assign(fresh(now + rnd(0, 2500)), {f: 0}); }
    const list = ridges.slice().sort((x, y) => x.f - y.f);   // far ridges first, near ones drawn over them
    draw(gp, P, now, list); draw(gh, Hc, now, list);
  };
  raf = requestAnimationFrame(frame);
}

/* ---------- Fjord: the wave as before, under a still shore line where the fjord meets the land ---------- */
function startFjord(){
  const bs = getComputedStyle(document.body).backgroundImage, hs = getComputedStyle(hdr).backgroundImage;
  document.body.classList.add('pm-hide');
  const yS = Math.max(40, HH - 24), m = `linear-gradient(to bottom,transparent ${yS + 14}px,#000 ${yS + 50}px)`;
  const mk = img => frag(`<div style="position:absolute;left:-400px;top:-40px;width:${W + 800}px;height:${H + 80}px;-webkit-mask-image:${m};mask-image:${m}"><div style="position:absolute;inset:0;background-repeat:repeat;background-size:400px 400px"></div></div>`);
  const a = mk(bs), b = mk(hs); a.firstChild.style.backgroundImage = bs; b.firstChild.style.backgroundImage = hs; page.appendChild(a); head.appendChild(b);
  // the masks stay put; the drift (slow, sideways) and the wash (back and forth, 4.5 s) move the water inside them
  anim([a.firstChild, b.firstChild], Array.from({length: 21}, (_, k) => ({transform: `translate(${k * 20}px,${k % 2 ? 11 : -11}px)`, easing: 'ease-in-out'})), {duration: 94500, iterations: Infinity});
  // the shore: a low land line from the ridge library, still
  const lib = ridgeLib(), src = lib[lib.length - 1] || [];
  const ys = src.map(p => p[1]), top = Math.min(...ys), bot = Math.max(...ys);
  const pts = src.map(([x, y]) => [x / 1024 * W, yS - 14 + (y - top) / (bot - top || 1) * 18]);
  twin(`<svg style="position:absolute;left:0;top:0;overflow:visible" width="${W}" height="1"><path class="pm-shore" d="${d(pts)} M0,${yS + 22} L${W},${yS + 22}"/></svg>`);
  // the sun or moon above the far shore, and its reflection: broken streaks on the water under it, wider and further
  // apart as they come closer, each glittering on its own and washing with the waves
  const sr = Math.max(10, W * .03), sx = W * .66, sy = yS - 14 - sr - 4;
  twin(`<svg class="pm-sun" style="position:absolute;left:0;top:0;overflow:visible" width="1" height="1">${orb(sx, sy, sr)}</svg>`);
  // the moon's reflection follows how much of it is lit: narrow and faint at a crescent, broad at full moon
  const lit = dark && typeof moonIllum === 'function' ? Math.max(.08, moonIllum(new Date()).fraction) : 1, kw = dark ? .35 + .65 * lit : 1, ko = dark ? .4 + .6 * lit : 1;
  const lines = [];
  let y = yS + 28, gap = 5;
  for (let i = 0; i < 18 && y < H * .55; i++){
    const f = i / 17, w = sr * (.7 + 3.4 * f) * rnd(.6, 1.15) * kw, x = sx + rnd(-sr * .25, sr * .25) * (1 + f);
    lines.push(`<line class="pm-rf" x1="${(x - w / 2).toFixed(1)}" y1="${y.toFixed(1)}" x2="${(x + w / 2).toFixed(1)}" y2="${y.toFixed(1)}" style="stroke-opacity:${dark ? `calc(var(--a) * ${(1.6 * ko * (1 - f * .65)).toFixed(2)})` : (.95 * (1 - f * .55)).toFixed(2)}"/>`);
    y += gap; gap *= 1.17;
  }
  const rf = twin(`<svg style="position:absolute;left:0;top:0;overflow:visible" width="1" height="1"><g>${lines.join('')}</g></svg>`);
  anim(rf.map(e => e.firstChild), Array.from({length: 21}, (_, k) => ({transform: `translateY(${k % 2 ? 4 : -4}px)`, easing: 'ease-in-out'})), {duration: 94500, iterations: Infinity});
  rf.forEach(e => [...e.querySelectorAll('.pm-rf')].forEach(l => {
    const d = rnd(1400, 3200);
    const a = l.animate([{opacity: 1}, {opacity: rnd(.15, .45), offset: rnd(.3, .6)}, {opacity: 1}], {duration: d, iterations: Infinity, delay: -rnd(0, d), easing: 'ease-in-out'});
    anims.add(a); if (document.hidden) a.pause();
  }));
}

/* ---------- Lett bris: wind. A = drifting streaks (canvas), B = still flow lines with dashes running along ---------- */
function startBrisA(){
  document.body.classList.add('pm-hide');
  const dpr = Math.min(1.5, devicePixelRatio || 1);
  const mkc = (h, el) => { const c = document.createElement('canvas'); c.width = W * dpr; c.height = h * dpr; c.style.cssText = `position:absolute;left:0;top:0;width:${W}px;height:${h}px`; el.appendChild(c); const g = c.getContext('2d'); g.scale(dpr, dpr); g.lineCap = 'round'; return g; };
  const gp = mkc(H, page), gh = mkc(HH + 4, head);
  const cs = getComputedStyle(document.body), ink = dark ? '#74B4EA' : '#2E6FA3', hink = dark ? '#FFFFFF' : (cs.getPropertyValue('--hdt').trim() || '#17324A');
  const aP = dark ? .32 : .42, aH = dark ? .26 : .34;
  const T = Math.max(W, H) * 1.1, n = Math.round(W * H / 2000);
  const ps = Array.from({length: n}, () => ({x: rnd(0, W), y: rnd(0, H), age: rnd(0, 120), life: rnd(70, 170)}));
  let last = 0, t0 = performance.now();
  const frame = now => {
    raf = requestAnimationFrame(frame);
    if (now - last < 41) return; last = now;   // 24 pictures a second: smooth enough for slow streaks
    const t = (now - t0) / 1000;
    for (const g of [gp, gh]){ g.globalCompositeOperation = 'destination-out'; g.fillStyle = 'rgba(0,0,0,.075)'; g.fillRect(0, 0, W, H); g.globalCompositeOperation = 'source-over'; }
    gp.strokeStyle = ink; gh.strokeStyle = hink; gp.lineWidth = gh.lineWidth = 1.1;
    for (const p of ps){
      const [ux, uy, m] = field(p.x, p.y, t, T), sp = .5 + 1.6 * m;
      const nx = p.x + ux * sp, ny = p.y + uy * sp, fade = Math.min(1, p.age / 15, (p.life - p.age) / 15);
      const al = Math.max(0, m * fade);
      gp.globalAlpha = aP * al; gp.beginPath(); gp.moveTo(p.x, p.y); gp.lineTo(nx, ny); gp.stroke();
      if (p.y < HH + 4){ gh.globalAlpha = aH * al; gh.beginPath(); gh.moveTo(p.x, p.y); gh.lineTo(nx, ny); gh.stroke(); }
      p.x = nx; p.y = ny; p.age++;
      if (p.age > p.life || p.x < -10 || p.x > W + 10 || p.y < -10 || p.y > H + 10){ p.x = rnd(-5, W); p.y = rnd(0, H); p.age = 0; p.life = rnd(70, 170); }
    }
    gp.globalAlpha = gh.globalAlpha = 1;
  };
  raf = requestAnimationFrame(frame);
}
/* ---------- glints: Sand (quartz), Berg (mica), Snø (ice); each comes back somewhere new ---------- */
function glints(kind){
  const cfg = {
    sand: {n: 26, life: [450, 950], pause: [300, 5000], col: '#FFF4D6', shape: () => star(rnd(.8, 1.5))},
    berg: {n: 12, life: [2000, 3200], pause: [1500, 5000], col: '#F2F6FA', shape: () => flake(rnd(4.5, 7.5), rnd(0, 180))},
    sno: {n: 12, life: [900, 1600], pause: [1000, 6000], col: '#E8F3FF', shape: () => star(rnd(1, 1.8))}
  }[kind];
  function star(r){ return `<circle r="${r * 2.6}" fill="url(#pmg)"/><path d="M0 ${-r * 2.2} L${r * .35} ${-r * .35} L${r * 2.2} 0 L${r * .35} ${r * .35} L0 ${r * 2.2} L${-r * .35} ${r * .35} L${-r * 2.2} 0 L${-r * .35} ${-r * .35}Z" fill="${cfg.col}" stroke="rgba(0,0,0,.2)" stroke-width=".3"/>`; }
  function flake(l, rot){ return `<g transform="rotate(${rot})"><ellipse rx="${l * 1.3}" ry="${l * .5}" fill="url(#pmg)"/><path d="M${-l} 0 L0 ${-l * .2} L${l} 0 L0 ${l * .2}Z" fill="${cfg.col}" stroke="rgba(0,0,0,.22)" stroke-width=".3"/></g>`; }
  twin(`<svg width="0" height="0" style="position:absolute"><defs><radialGradient id="pmg"><stop offset="0" stop-color="${cfg.col}" stop-opacity=".75"/><stop offset="1" stop-color="${cfg.col}" stop-opacity="0"/></radialGradient></defs></svg>`);
  for (let i = 0; i < cfg.n; i++){
    const els = twin(`<svg style="position:absolute;left:0;top:0;overflow:visible" width="1" height="1"><g class="pm-gl" style="opacity:0"></g></svg>`);
    const go = () => {
      const html = cfg.shape(); els.forEach(e => { e.firstChild.innerHTML = html; });
      place(els, rnd(8, W - 8), rnd(8, H - 70));
      const life = rnd(...cfg.life);
      const a = anim(els.map(e => e.firstChild), [{opacity: 0, transform: 'scale(.4)'}, {opacity: 1, transform: 'scale(1)', offset: kind === 'berg' ? .35 : .45}, {opacity: 1, transform: 'scale(1)', offset: kind === 'berg' ? .6 : .55}, {opacity: 0, transform: 'scale(.6)'}], {duration: life, easing: 'ease-in-out'});
      a[0].addEventListener('finish', () => later(go, rnd(...cfg.pause)));
    };
    later(go, rnd(0, cfg.pause[1]));
  }
  if (kind !== 'berg') return;
  // mica veins: now and then a short line of flakes lights up one after another, as when you walk past a rock face
  const vein = Array.from({length: 7}, () => twin(`<svg style="position:absolute;left:0;top:0;overflow:visible" width="1" height="1"><g class="pm-gl" style="opacity:0"></g></svg>`));
  const run = () => {
    const n = Math.round(rnd(4, 7)), len = rnd(40, 90), ang = rnd(-.6, .6) + (Math.random() < .5 ? 0 : Math.PI / 2), x0 = rnd(20, W - 20), y0 = rnd(20, H - 120), rot = ang * 180 / Math.PI;
    for (let i = 0; i < n; i++){
      const els = vein[i], t = i / (n - 1), html = flake(rnd(3.5, 6), rot + rnd(-25, 25));
      els.forEach(e => { e.firstChild.innerHTML = html; });
      place(els, x0 + Math.cos(ang) * len * t + rnd(-3, 3), y0 + Math.sin(ang) * len * t + rnd(-3, 3));
      anim(els.map(e => e.firstChild), [{opacity: 0, transform: 'scale(.4)'}, {opacity: 1, transform: 'scale(1)', offset: .35}, {opacity: 1, transform: 'scale(1)', offset: .55}, {opacity: 0, transform: 'scale(.6)'}], {duration: rnd(1200, 1800), delay: i * rnd(120, 220), easing: 'ease-in-out', fill: 'backwards'});
    }
    later(run, rnd(8000, 18000));
  };
  later(run, rnd(2500, 6000));
}

/* ---------- Snø: two layers of falling crystals in front of a still drift line ---------- */
function crystal(r, rot){
  let s = '';
  for (let k = 0; k < 6; k++){
    const a = (rot + 60 * k) * RAD; s += `M0,0L${(r * Math.cos(a)).toFixed(1)},${(r * Math.sin(a)).toFixed(1)}`;
    for (const sd of [-1, 1]){ const bx = .55 * r * Math.cos(a), by = .55 * r * Math.sin(a), b = a + sd * Math.PI / 4; s += `M${bx.toFixed(1)},${by.toFixed(1)}L${(bx + .32 * r * Math.cos(b)).toFixed(1)},${(by + .32 * r * Math.sin(b)).toFixed(1)}`; }
  }
  return s;
}
function startSno(){
  document.body.classList.add('pm-hide');
  // a still snowy mountain landscape low on the page (two soft ridges cut from the Rondane lines), with the snow
  // gathering towards the tab bar: a faint tint that grows towards the bottom (darker on light, lighter on dark)
  const lib = ridgeLib(), soft = pts => {   // fewer points, joined by smooth curves: snow rounds the ridges
    const p = pts.filter((_, i) => i % 4 === 0 || i === pts.length - 1);
    let out = `M${p[0][0].toFixed(1)},${p[0][1].toFixed(1)}`;
    for (let i = 1; i < p.length; i++){ const [x0, y0] = p[i - 1], [x1, y1] = p[i]; out += `Q${x0.toFixed(1)},${y0.toFixed(1)} ${((x0 + x1) / 2).toFixed(1)},${((y0 + y1) / 2).toFixed(1)}`; }
    return out + `L${p[p.length - 1][0].toFixed(1)},${p[p.length - 1][1].toFixed(1)}`;
  };
  const ridge = (src, yBase, amp, mir) => {
    const ys = src.map(q => q[1]), top = Math.min(...ys), bot = Math.max(...ys);
    return src.map(([x, y]) => [(mir ? 1024 - x : x) / 1024 * (W + 20) - 10, yBase + (y - top) / (bot - top || 1) * amp]).sort((a, b) => a[0] - b[0]);
  };
  const far = ridge(lib[0] || [], H - 230, 60, false), near = ridge(lib[3] || lib[0] || [], H - 170, 46, true);
  const fill = pts => soft(pts) + ` L${W + 10},${H} L-10,${H}Z`;
  twin(`<svg style="position:absolute;left:0;top:0" width="${W}" height="${H}"><defs><linearGradient id="pmSnowG" x1="0" y1="${H - 230}" x2="0" y2="${H}" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="currentColor" stop-opacity="0"/><stop offset="1" stop-color="currentColor" stop-opacity="1"/></linearGradient></defs>`
    + `<path class="pm-sfar" d="${fill(far)}"/><path class="pm-snear" d="${fill(near)}"/><path class="pm-drift b" d="${soft(far)}"/><path class="pm-drift" d="${soft(near)}"/></svg>`);
  const layer = (n, r, dur, cls) => {
    for (let i = 0; i < n; i++){
      const els = twin(`<svg style="position:absolute;left:0;top:0;overflow:visible" width="1" height="1"><path class="${cls}"/></svg>`);
      const fall = (first) => {
        const rr = rnd(...r), x = rnd(0, W), sway = rnd(6, 12), du = rnd(...dur), rot = rnd(-40, 40);
        els.forEach(e => e.firstChild.setAttribute('d', crystal(rr, rnd(0, 60))));
        const kf = [0, .25, .5, .75, 1].map((f, k) => ({offset: f, transform: `translate(${x + sway * [0, 1, 0, -1, 0][k]}px,${-20 + (H + 40) * f}px) rotate(${rot * f}deg)`}));
        const a = anim(els, kf, {duration: du, easing: 'linear', fill: 'both'});
        if (first) a.forEach(q => { q.currentTime = rnd(0, du); });
        a[0].addEventListener('finish', () => later(() => fall(false), rnd(0, 3000)));
      };
      fall(true);
    }
  };
  layer(Math.round(W * H / 26000), [3.5, 5.5], [34000, 46000], 'pm-flk b');
  layer(Math.round(W * H / 42000), [7, 10], [20000, 26000], 'pm-flk');
  glints('sno');
}

/* ---------- Mose: sun flecks through branches above; the moss stays still ---------- */
// sunbeams from the canopy: a few soft slanting shafts of light that slowly brighten and fade, each in its own rhythm,
// swaying a little; motes (pollen, dust) drift slowly through them and glint now and then
function startBeams(){
  const ang = rnd(16, 26) * (Math.random() < .5 ? 1 : -1), ox = ang > 0 ? W * rnd(.55, .85) : W * rnd(.15, .45), nb = dark ? 3 : 4;
  for (let i = 0; i < nb; i++){
    const w = rnd(26, 70), off = (i - (nb - 1) / 2) * rnd(40, 70) + rnd(-15, 15), len = H * 1.5;
    const els = twin(`<div class="pm-beam" style="position:absolute;left:${(ox + off - w / 2).toFixed(0)}px;top:${(-H * .15).toFixed(0)}px;width:${w.toFixed(0)}px;height:${len.toFixed(0)}px;transform-origin:50% 0;transform:rotate(${ang.toFixed(1)}deg);opacity:0"></div>`);
    const d = rnd(9000, 16000), lo = rnd(.15, .35), hi = rnd(.75, 1);
    anim(els, [{opacity: lo, transform: `rotate(${ang.toFixed(1)}deg)`}, {opacity: hi, transform: `rotate(${(ang + rnd(-1.2, 1.2)).toFixed(1)}deg)`}], {duration: d, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out', delay: -rnd(0, d)});
  }
  const nm = dark ? 8 : 14;
  for (let i = 0; i < nm; i++){
    const els = twin(`<svg style="position:absolute;left:0;top:0;overflow:visible" width="1" height="1"><circle class="pm-mote" r="${rnd(.9, 1.8).toFixed(1)}"/></svg>`);
    const fly = first => {
      const x0 = rnd(0, W), y0 = first ? rnd(0, H) : rnd(-10, H * .6), du = rnd(18000, 32000), pts = [];
      for (let k = 0; k <= 6; k++) pts.push([x0 + Math.sin(k * rnd(.6, 1.2)) * rnd(10, 30) + k * rnd(-6, 6), y0 + k * rnd(12, 26)]);
      const kf = pts.map(([x, y], k) => ({offset: k / 6, transform: `translate(${x.toFixed(0)}px,${y.toFixed(0)}px)`, opacity: k === 0 || k === 6 ? 0 : (k % 2 ? 1 : .35)}));
      const a = anim(els, kf, {duration: du, easing: 'linear', fill: 'both'});
      a[0].addEventListener('finish', () => later(() => fly(false), rnd(500, 5000)));
    };
    fly(true);
  }
}
// sunlight through branches: clusters of small soft spots (the gaps between leaves) that sway together as the
// branches move, each spot brightening and dimming on its own; a cluster fades, and forms again somewhere new
function startMose(){
  const nc = dark ? 1 : 2, ns = dark ? 7 : 12;
  startBeams();
  for (let c = 0; c < nc; c++){
    const els = twin(`<div class="pm-dapple" style="position:absolute;left:0;top:0;opacity:0"><div style="position:absolute;left:0;top:0"></div></div>`);
    const inner = els.map(e => e.firstChild);
    let held = [];   // this cluster's endless animations (sway, spots): cancelled before the next round, so they never pile up
    const life = () => {
      held.forEach(x => { try { x.cancel(); } catch(e){} anims.delete(x); }); held = [];
      const R = rnd(80, 140), cx = rnd(-20, W + 20), cy = rnd(-20, H - 60), spots = [];
      for (let i = 0; i < ns; i++){
        const rr = R * Math.sqrt(Math.random()), t = rnd(0, Math.PI * 2), sz = rnd(10, 40) * (1 - rr / R * .4), sx = rnd(1, 1.45);
        spots.push({x: Math.cos(t) * rr, y: Math.sin(t) * rr * .8, sz, sx, rot: rnd(0, 180), op: rnd(.45, 1), br: rnd(1800, 4800)});
      }
      // leaf shade: larger soft dark shapes around the light, moving with it (light mode only)
      const shade = dark ? [] : Array.from({length: Math.round(rnd(5, 8))}, () => { const t = rnd(0, Math.PI * 2), rr = R * rnd(.5, 1.25), sz = rnd(60, 140); return {x: Math.cos(t) * rr, y: Math.sin(t) * rr * .8, sz, sx: rnd(1, 1.6), rot: rnd(0, 180)}; });
      inner.forEach(el => {
        el.innerHTML = shade.map(p => `<i class="pm-shade" style="width:${p.sz.toFixed(0)}px;height:${p.sz.toFixed(0)}px;left:${(p.x - p.sz / 2).toFixed(0)}px;top:${(p.y - p.sz / 2).toFixed(0)}px;transform:rotate(${p.rot.toFixed(0)}deg) scaleX(${p.sx.toFixed(2)})"></i>`).join('') + spots.map(p => `<i class="pm-spot" style="width:${p.sz.toFixed(0)}px;height:${p.sz.toFixed(0)}px;left:${(p.x - p.sz / 2).toFixed(0)}px;top:${(p.y - p.sz / 2).toFixed(0)}px;transform:rotate(${p.rot.toFixed(0)}deg) scaleX(${p.sx.toFixed(2)});opacity:${p.op.toFixed(2)}"></i>`).join('');
        [...el.querySelectorAll('.pm-spot')].forEach((sp, i) => { const a = sp.animate([{opacity: spots[i].op}, {opacity: spots[i].op * rnd(.15, .45)}], {duration: spots[i].br, iterations: Infinity, direction: 'alternate', easing: 'ease-in-out', delay: -rnd(0, spots[i].br)}); anims.add(a); held.push(a); if (document.hidden) a.pause(); });
      });
      place(els, cx, cy);
      // the branches sway: the whole cluster drifts a little back and forth, two rhythms on top of each other
      const sw = rnd(6, 13), sd = rnd(3500, 6500);
      held.push(...anim(inner, [{transform: 'translate(0,0)'}, {transform: `translate(${sw}px,${(sw * rnd(-.5, .5)).toFixed(1)}px)`, offset: .4}, {transform: `translate(${(-sw * .6).toFixed(1)}px,${(sw * rnd(-.4, .4)).toFixed(1)}px)`, offset: .75}, {transform: 'translate(0,0)'}], {duration: sd, iterations: Infinity, easing: 'ease-in-out'}));
      const stay = rnd(14000, 26000);
      const a = anim(els, [{opacity: 0}, {opacity: 1, offset: .15}, {opacity: 1, offset: .85}, {opacity: 0}], {duration: stay, easing: 'ease-in-out'});
      a[0].addEventListener('finish', () => later(life, rnd(500, 4000)));
    };
    later(life, c * rnd(1500, 4000));
  }
}

/* ---------- Sommereng: seeds on a light breeze; the meadow stays still ---------- */
const T0 = performance.now();
function wind(t){
  const dir = -48 + 36 * Math.sin(2 * Math.PI * t / 32 + .7) + 14 * Math.sin(2 * Math.PI * t / 11);
  const sp = 20 * Math.max(.18, .75 + .45 * Math.sin(2 * Math.PI * t / 19 + 1.1) + .2 * Math.sin(2 * Math.PI * t / 7));
  const a = dir * RAD; return [Math.cos(a) * sp, Math.sin(a) * sp];
}
// the meadow drawn as shapes (same motif as the still pattern), so single dandelions can sway on their stems
function dandelionD(cx, cy, r, stem){
  let dd = `M${cx},${cy + 2}Q${cx - 4},${cy + stem * .5} ${cx + 2},${cy + stem}`, dots = '';
  for (let k = 0; k < 18; k++){
    const a = k * 20 * RAD, x = cx + r * Math.cos(a), y = cy + r * Math.sin(a);
    dd += `M${(cx + 2.2 * Math.cos(a)).toFixed(1)},${(cy + 2.2 * Math.sin(a)).toFixed(1)}L${x.toFixed(1)},${y.toFixed(1)}`;
    dots += `M${x.toFixed(1)},${y.toFixed(1)}h0`;
  }
  return [dd, dots];
}
const grassD = (x, y, h) => [[0, -6, 1], [4, 3, .8], [7, 9, .65], [-3, -11, .55]].map(([dx, bend, f]) => `M${x + dx},${y}Q${(x + dx + bend * .4).toFixed(1)},${(y - h * f * .6).toFixed(1)} ${x + dx + bend},${(y - h * f).toFixed(1)}`).join('');
function startMeadow(){
  document.body.classList.add('pm-hide');
  const T = 320, flowers = [];
  let grass = '';
  for (let ty = 0; ty < H + T; ty += T) for (let tx = 0; tx < W + T; tx += T){
    grass += grassD(tx + 150, ty + 140, 40) + grassD(tx + 30, ty + 300, 32) + grassD(tx + 270, ty + 300, 26);
    flowers.push([tx + 70, ty + 70, 16, 60], [tx + 230, ty + 180, 11, 45]);
  }
  twin(`<svg style="position:absolute;left:0;top:0" width="${W}" height="${H}"><path class="pm-mw" d="${grass}"/></svg>`);
  const fl = flowers.map(([cx, cy, r, st]) => {
    const [dd, dots] = dandelionD(cx, cy, r, st);
    const els = twin(`<svg style="position:absolute;left:0;top:0;overflow:visible" width="1" height="1"><g class="pm-dl" style="transform-origin:${cx + 2}px ${cy + st}px"><path class="pm-mw" d="${dd}"/><path class="pm-mwd" d="${dots}"/></g></svg>`);
    // seen: the flower head is on the screen (heads cut by the edge or below the tab bar don't count)
    return {g: els.map(e => e.firstChild), busy: false, seen: cx > r && cx < W - r && cy > r && cy < H - 80};
  });
  // a quarter of the dandelions on the screen sway at a time (at least two), so a phone gets as much life as a big screen
  const seen = fl.filter(f => f.seen), target = Math.max(2, Math.round(seen.length * .25)), gap = 8000 / target;
  // now and then one dandelion sways on its stem, leaning first the way the breeze blows, then settling
  const sway = () => {
    const free = seen.filter(f => !f.busy);
    if (free.length){
      const f = pick(free), lean = (wind((performance.now() - T0) / 1000)[0] >= 0 ? 1 : -1) * rnd(4, 8);
      f.busy = true;
      const a = anim(f.g, [{transform: 'rotate(0deg)'}, {transform: `rotate(${lean}deg)`, offset: .3}, {transform: `rotate(${-lean * .45}deg)`, offset: .62}, {transform: `rotate(${lean * .18}deg)`, offset: .85}, {transform: 'rotate(0deg)'}], {duration: rnd(6500, 9500), easing: 'ease-in-out'});
      a[0].addEventListener('finish', () => { f.busy = false; });
      a[0].addEventListener('cancel', () => { f.busy = false; });
    }
    later(sway, rnd(gap * .6, gap * 1.4));
  };
  later(sway, rnd(500, 1500));
}
function startEng(){
  startMeadow();
  const seed = `<g stroke="currentColor" fill="none" stroke-linecap="round" class="pm-seed"><path d="M0 0 V7"/><path d="M0 0 L-3.5 -2.5 M0 0 L-2 -3.8 M0 0 L0 -4.2 M0 0 L2 -3.8 M0 0 L3.5 -2.5"/><ellipse cx="0" cy="8.3" rx=".6" ry="1.3" fill="currentColor" stroke="none"/></g>`;
  const n = 7;
  for (let i = 0; i < n; i++){
    const els = twin(`<svg style="position:absolute;left:0;top:0;overflow:visible" width="1" height="1"><g class="pm-rock">${seed}</g></svg>`);
    anim(els.map(e => e.firstChild), [{transform: 'rotate(-13deg)'}, {transform: 'rotate(13deg)'}], {duration: rnd(2600, 4600), iterations: Infinity, direction: 'alternate', easing: 'ease-in-out'});
    const fly = (first) => {
      let x = first ? rnd(0, W) : rnd(-20, W * .8), y = first ? rnd(0, H) : rnd(H * .45, H + 10);
      const sc = rnd(.8, 1.35), t0 = (performance.now() - T0) / 1000, pts = [[x, y]];
      let k = 0;
      for (; k < 60; k++){ const [vx, vy] = wind(t0 + k); x += vx + rnd(-3, 3); y += vy + rnd(-3, 3) - 2; pts.push([x, y]); if (x < -30 || x > W + 30 || y < -30 || y > H + 30) break; }
      const kf = pts.map(([px, py], j) => ({offset: j / (pts.length - 1), transform: `translate(${px}px,${py}px) scale(${sc})`, opacity: j === 0 ? 0 : j === pts.length - 1 ? 0 : 1}));
      const a = anim(els, kf, {duration: (pts.length - 1) * 1000, easing: 'linear', fill: 'both'});
      a[0].addEventListener('finish', () => later(() => fly(false), rnd(1000, 6000)));
    };
    later(() => fly(true), i * 600);
  }
}

function sync(){
  if (!document.body) return;
  const go = moving(), sk = document.body.getAttribute('data-skin');
  if (!go && key === '') return;   // not moving before or now: nothing to stop, and no need to measure the header
  W = innerWidth; H = innerHeight; HH = hdr.getBoundingClientRect().height; dark = isDark();
  const k = go ? [sk, dark, W, H, Math.round(HH)].join('|') : '';
  if (k === key) return;
  key = k; stop();
  if (!go) return;
  document.body.classList.add('pm-on');
  ({fjell: startFjell, fjord: startFjord, bris: startBrisA, sand: () => glints('sand'), berg: () => glints('berg'), sno: startSno, mose: startMose, eng: startEng}[sk] || (() => {}))();
}
// bodyClasses() calls pmSyncFn(); Nødmodus (sosopen) and the skin are also watched here
new MutationObserver(() => requestAnimationFrame(sync)).observe(document.body, {attributes: true, attributeFilter: ['class', 'data-skin']});
let rt = 0; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(sync, 300); });
requestAnimationFrame(sync);
return () => requestAnimationFrame(sync);
})();

