// The picture inside the theme switch: a pixel-art lake whose sun sets behind
// the mountains, under a glass ball. `t` is the time of day, 0 noon to 1 midnight.
import { roundedDisplayValue } from '../lib/format.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const sst = (a, b, t) => { t = clamp((t - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const hx = h => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mixC = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
const rgb = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
/** The colour at time t between key frames. */
function ramp(keys, t) {
  for (let i = 1; i < keys.length; i++) if (t <= keys[i][0]) { const [t0, c0] = keys[i - 1], [t1, c1] = keys[i]; return mixC(c0, c1, (t - t0) / (t1 - t0)); }
  return keys[keys.length - 1][1];
}
const K = arr => arr.map(([t, h]) => [t, hx(h)]);

const COLS = 120, ROWS = 40, HZ = 26;
const SKY_T = K([[0, '#3f74c8'], [.3, '#4c79c2'], [.42, '#6d6aa8'], [.5, '#4a3a7a'], [.6, '#2a2552'], [.78, '#121839'], [1, '#070a1c']]);
const SKY_B = K([[0, '#a6cdee'], [.3, '#c3d6e6'], [.42, '#f2b679'], [.5, '#f08a6c'], [.6, '#7c5c8e'], [.78, '#2b2d5e'], [1, '#121733']]);
const MTN_B = K([[0, '#7f93b8'], [.42, '#8a7aa6'], [.5, '#6a5689'], [.62, '#3c3563'], [1, '#161a35']]);
const MTN_F = K([[0, '#5e7d94'], [.42, '#6b6187'], [.55, '#43385e'], [1, '#11152b']]);
const HILL = K([[0, '#4a8a4c'], [.35, '#4f7f44'], [.48, '#5c5a3c'], [.6, '#2d3434'], [1, '#0b1418']]);
const PINE = K([[0, '#2f6a3a'], [.45, '#33503a'], [.6, '#1b2a2a'], [1, '#070f13']]);
const WALL = K([[0, '#b0703f'], [.45, '#b0603a'], [.6, '#4a3433'], [1, '#1a1520']]);
const ROOF = K([[0, '#c23b2e'], [.45, '#c4432e'], [.6, '#4d2630'], [1, '#1d1222']]);
const CAB = K([[0, '#e07b39'], [.45, '#e98a3c'], [.6, '#5a3a35'], [1, '#22161f']]);
const CLOUD = K([[0, '#f4f7fb'], [.4, '#f6e2cf'], [.5, '#f2a98d'], [.6, '#6c587e'], [1, '#232848']]);
const BEZ = K([[0, '#f4ede3'], [.5, '#f0e2d6'], [.62, '#3a3d4c'], [1, '#2b2e3b']]);
const BEZ2 = K([[0, '#e4d8c8'], [.5, '#e0cbbb'], [.62, '#2a2c38'], [1, '#1e2029']]);


// Relief, stars and trees are the same on every visit.
let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const noise1 = (n, oct, amp) => { const a = new Float32Array(n); for (const [f, w] of oct) { const ph = rnd() * 9; for (let i = 0; i < n; i++) a[i] += Math.sin(i * f + ph) * w; } return a.map(v => v * amp); };
const peak = (x, list) => Math.max(...list.map(([p, h, sl]) => h - Math.abs(x - p) * sl));
const nB = noise1(COLS, [[.31, .6], [.7, .3]], 1);
const hB = Array.from({length: COLS}, (_, i) => HZ - Math.max(2, peak(i, [[28, 9, .45], [60, 13, .38], [96, 10, .42], [118, 7, .5]]) + nB[i]));
const hM = Array.from({length: COLS}, (_, i) => HZ - Math.max(0, peak(i, [[50, 7, .5], [72, 8.5, .55]]) + nB[(i + 40) % COLS] * .6));
const hF = noise1(COLS, [[.11, 1], [.27, .4]], 1.4).map((v, i) => 22 + v);
const STARS = Array.from({length: 70}, () => ({x: rnd() * COLS | 0, y: rnd() * 22 | 0, p: rnd() * 6.28, s: .5 + rnd() * .5}));
const CLOUDS = [{x: 8, y: 4, w: 9}, {x: 52, y: 7, w: 12}, {x: 88, y: 3, w: 8}, {x: 110, y: 9, w: 7}];
const PINES = [[3, 24, 6], [6, 25, 5], [26, 24, 6], [30, 25, 4], [86, 24, 5], [92, 23, 7], [97, 24, 6], [113, 24, 6], [117, 25, 4]];

function drawLow(g, gx, low, glowC, t, time) {
  const night = sst(.5, .82, t), dusk = Math.exp(-Math.pow((t - .48) / .09, 2));
  g.clearRect(0, 0, COLS, ROWS); gx.clearRect(0, 0, COLS, ROWS);
  const sk = g.createLinearGradient(0, 0, 0, HZ); sk.addColorStop(0, rgb(ramp(SKY_T, t))); sk.addColorStop(1, rgb(ramp(SKY_B, t)));
  g.fillStyle = sk; g.fillRect(0, 0, COLS, HZ);
  // stars
  if (night > .01) for (const s of STARS) { const a = night * s.s * (.6 + .4 * Math.sin(time * 1.7 + s.p)); g.fillStyle = `rgba(255,250,235,${a})`; g.fillRect(s.x, s.y, 1, 1); if (a > .55) { gx.fillStyle = `rgba(255,250,235,${a * .5})`; gx.fillRect(s.x, s.y, 1, 1); } }
  // sun
  const u = clamp(t / .5, 0, 1), sxp = 38 + u * 46, syp = 5 + u * u * 20.5;
  if (t < .56) { const sc = mixC(hx('#fffbe6'), hx('#ff7a3a'), sst(.2, .5, t)), r = 2.6 + u * 1.2;
    const gr = g.createRadialGradient(sxp, syp, 0, sxp, syp, r * 4); gr.addColorStop(0, rgb(sc, .45)); gr.addColorStop(1, rgb(sc, 0)); g.fillStyle = gr; g.fillRect(sxp - r * 4, syp - r * 4, r * 8, r * 8);
    g.fillStyle = rgb(sc); g.beginPath(); g.arc(sxp, syp, r, 0, 7); g.fill(); gx.fillStyle = rgb(sc, .9); gx.beginPath(); gx.arc(sxp, syp, r, 0, 7); gx.fill(); }
  // moon
  const v = sst(.55, 1, t); if (v > 0) { const mx = 6 + v * 15, my = 24 - v * 17;
    g.fillStyle = `rgba(250,244,220,${sst(.55, .7, t)})`; g.beginPath(); g.arc(mx, my, 2.6, 0, 7); g.fill();
    g.fillStyle = rgb(mixC(ramp(SKY_T, t), ramp(SKY_B, t), my / HZ)); g.beginPath(); g.arc(mx + 1.6, my - 1, 2.4, 0, 7); g.fill();
    gx.fillStyle = 'rgba(250,244,220,.7)'; gx.beginPath(); gx.arc(mx - .8, my + .4, 1.6, 0, 7); gx.fill(); }
  // clouds
  const cc = ramp(CLOUD, t);
  for (const c of CLOUDS) { const x = ((c.x + time * .7) % (COLS + 20)) - 10 | 0;
    g.fillStyle = rgb(cc, .92 - night * .4); g.fillRect(x, c.y, c.w, 2); g.fillRect(x + 2, c.y - 1, c.w - 5, 1); g.fillRect(x + 1, c.y + 2, c.w - 2, 1); }
  // a plane by day
  if (t < .45) { const px = (time * 4 % 160) - 20 | 0; g.fillStyle = 'rgba(70,80,100,.8)'; g.fillRect(px, 11, 4, 1); g.fillRect(px + 1, 10, 1, 1); }
  // mountains
  g.fillStyle = rgb(ramp(MTN_B, t)); for (let x = 0; x < COLS; x++) g.fillRect(x, hB[x] | 0, 1, HZ - (hB[x] | 0));
  g.fillStyle = rgb(ramp(MTN_F, t)); for (let x = 0; x < COLS; x++) { const h = roundedDisplayValue(hM[x]); if (h < HZ) g.fillRect(x, h, 1, HZ - h); }
  if (t < .62) { g.fillStyle = `rgba(250,250,255,${.75 * (1 - sst(.4, .62, t))})`; for (let x = 54; x < 67; x++) { const h = roundedDisplayValue(hB[x]); if (h < 16) g.fillRect(x, h, 1, Math.min(2, 16 - h)); } }
  g.fillStyle = rgb(ramp(HILL, t)); for (let x = 0; x < COLS; x++) { const h = hF[x] | 0; if (x < 42 || x > 82) g.fillRect(x, h, 1, HZ - h); }
  // firs
  g.fillStyle = rgb(ramp(PINE, t));
  for (const [x, y, h] of PINES) for (let k = 0; k < h; k++) { const w = 1 + ((k * .6) | 0); g.fillRect(x - (w >> 1), y - h + k, w, 1); }
  // the house on the left
  g.fillStyle = rgb(ramp(WALL, t)); g.fillRect(12, 21, 10, 5);
  g.fillStyle = rgb(ramp(ROOF, t)); for (let k = 0; k < 4; k++) g.fillRect(11 + k, 20 - k, 12 - k * 2, 1);
  g.fillRect(19, 16, 1, 2);
  const lit = sst(.46, .6, t), win = `rgba(255,205,110,${.15 + lit * .85})`;
  g.fillStyle = lit > .05 ? win : 'rgba(60,70,90,.8)'; g.fillRect(14, 22, 2, 2); g.fillRect(18, 22, 2, 2);
  if (lit > .05) { gx.fillStyle = `rgba(255,200,100,${lit})`; gx.fillRect(14, 22, 2, 2); gx.fillRect(18, 22, 2, 2); }
  // the cabin on the right
  g.fillStyle = rgb(ramp(CAB, t)); for (let k = 0; k < 6; k++) g.fillRect(101 - k, 20 + k, 2 + k * 2, 1);
  g.fillStyle = lit > .05 ? `rgba(255,190,90,${.2 + lit * .8})` : 'rgba(40,30,30,.8)'; g.fillRect(101, 23, 2, 3);
  if (lit > .05) { gx.fillStyle = `rgba(255,170,70,${lit})`; gx.fillRect(100, 22, 4, 4); }
  // shore
  g.fillStyle = rgb(mixC(ramp(HILL, t), [0, 0, 0], .25)); g.fillRect(0, HZ - 1, COLS, 1);
  // the lake mirrors the scene in ripples
  for (let y = HZ; y < ROWS; y++) { const d = y - HZ, sy = HZ - 1 - d * 1.15, dx = Math.sin(y * 1.3 + time * 2.2) * (.4 + d * .06);
    if (sy >= 0) { g.drawImage(low, 0, sy | 0, COLS, 1, dx, y, COLS, 1); gx.drawImage(glowC, 0, sy | 0, COLS, 1, dx, y, COLS, 1); } }
  const wt = g.createLinearGradient(0, HZ, 0, ROWS); const wc = mixC(ramp(SKY_T, t), [8, 14, 30], .35);
  wt.addColorStop(0, rgb(wc, .25)); wt.addColorStop(1, rgb(wc, .7)); g.fillStyle = wt; g.fillRect(0, HZ, COLS, ROWS - HZ);
  // the sun's path on the water
  if (t < .52) for (let y = HZ + 1; y < ROWS; y += 2) { const w = 2 + Math.sin(time * 3 + y) * 1.5; g.fillStyle = `rgba(255,${200 - dusk * 80},${140 - dusk * 60},${.35 * (1 - (y - HZ) / 16)})`; g.fillRect(sxp - w / 2 + Math.sin(y + time * 2), y, w, 1); }
  // warm haze at sunset
  if (dusk > .02) { g.fillStyle = `rgba(255,120,80,${dusk * .12})`; g.fillRect(0, 0, COLS, ROWS); }
}


const layer = (width, height) => Object.assign(document.createElement('canvas'), {width, height});

/** Draws into `canvas`. `resize(width)` fits it into that many CSS pixels and returns the ball's run. */
export function createDuskScene(canvas) {
  const sx = canvas.getContext('2d');
  const low = layer(COLS, ROWS), lx = low.getContext('2d'), glowC = layer(COLS, ROWS), gx = glowC.getContext('2d');
  const off = layer(1, 1), ox = off.getContext('2d');
  let W = 0, H = 0, CELL = 1, R = 1, X0 = 0, X1 = 1, grid = null, gridN = null;

  const mesh = (a, hi) => {
    const c = layer(CELL, CELL), x = c.getContext('2d'), gap = Math.max(1, roundedDisplayValue(CELL * .2)), s = CELL - gap;
    x.fillStyle = `rgba(6,8,16,${a})`; x.fillRect(0, 0, CELL, CELL); x.globalCompositeOperation = 'destination-out';
    x.beginPath(); if (x.roundRect) x.roundRect(gap / 2, gap / 2, s, s, s * .3); else x.rect(gap / 2, gap / 2, s, s); x.fill();
    x.globalCompositeOperation = 'source-over'; x.fillStyle = `rgba(255,255,255,${hi})`; x.fillRect(gap / 2 + s * .15, gap / 2 + s * .12, s * .35, s * .18);
    return ox.createPattern(c, 'repeat');
  };

  function resize(width) {
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    CELL = Math.max(2, Math.floor(width * dpr / COLS)); W = CELL * COLS; H = CELL * ROWS;
    canvas.width = off.width = W; canvas.height = off.height = H;
    canvas.style.width = `${W / dpr}px`; canvas.style.height = `${H / dpr}px`;
    grid = mesh(.22, .05); gridN = mesh(.62, .07);
    R = H * .47; X0 = R + CELL; X1 = W - R - CELL;
    return {start: X0 / dpr, run: (X1 - X0) / dpr, radius: R / dpr};
  }

  /** @returns the frame's colours at that time, for the rim around the canvas */
  function draw(t, v, time) {
    const bx = lerp(X0, X1, t), by = H / 2, vx = v * (X1 - X0), night = sst(.5, .8, t);
    drawLow(lx, gx, low, glowC, t, time);
    // the screen: coarse pixels, the LED grid over them, the lights' glow
    ox.imageSmoothingEnabled = false; ox.globalCompositeOperation = 'source-over'; ox.globalAlpha = 1;
    ox.drawImage(low, 0, 0, W, H);
    ox.fillStyle = grid; ox.globalAlpha = 1 - night; ox.fillRect(0, 0, W, H);
    ox.fillStyle = gridN; ox.globalAlpha = night; ox.fillRect(0, 0, W, H); ox.globalAlpha = 1;
    if ('filter' in ox) { ox.save(); ox.globalCompositeOperation = 'lighter'; ox.imageSmoothingEnabled = true; ox.filter = `blur(${CELL * 1.6}px)`; ox.globalAlpha = .55 + night * .35; ox.drawImage(glowC, 0, 0, W, H); ox.restore(); ox.filter = 'none'; }
    // shade from the rim
    const vg = ox.createLinearGradient(0, 0, 0, H); vg.addColorStop(0, 'rgba(0,0,0,.25)'); vg.addColorStop(.12, 'rgba(0,0,0,0)'); vg.addColorStop(.85, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.25)');
    ox.fillStyle = vg; ox.fillRect(0, 0, W, H);

    const g = sx; g.globalCompositeOperation = 'source-over'; g.drawImage(off, 0, 0);
    // the ball's shadow and the light it gathers
    const sh = g.createRadialGradient(bx + R * .15, by + R * .55, R * .2, bx + R * .15, by + R * .55, R * 1.05);
    sh.addColorStop(0, `rgba(0,0,0,${.32 + night * .2})`); sh.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = sh; g.beginPath(); g.ellipse(bx + R * .15, by + R * .55, R * 1.05, R * .55, 0, 0, 7); g.fill();
    const ca = g.createRadialGradient(bx + R * .55, by + R * .62, 0, bx + R * .55, by + R * .62, R * .45);
    ca.addColorStop(0, `rgba(255,248,225,${.28 * (1 - night) + .1})`); ca.addColorStop(1, 'rgba(255,248,225,0)'); g.fillStyle = ca; g.fillRect(bx, by, R * 1.2, R);
    // the lens: rings of falling magnification
    const N = 16;
    for (let i = 0; i < N; i++) { const r = R * (1 - i / N), q = r / R, s = 1.08 + 1.05 * (1 - q * q), sw = 2 * r / s;
      g.save(); g.beginPath(); g.arc(bx, by, r, 0, 7); g.clip();
      const skew = clamp(vx / (W * 2), -.08, .08) * r;
      g.drawImage(off, bx - sw / 2 - skew, by - sw / 2, sw, sw, bx - r, by - r, 2 * r, 2 * r); g.restore(); }
    // glass
    g.save(); g.beginPath(); g.arc(bx, by, R, 0, 7); g.clip();
    let gr = g.createRadialGradient(bx, by, R * .5, bx, by, R);
    gr.addColorStop(0, 'rgba(10,14,30,0)'); gr.addColorStop(.75, 'rgba(10,14,30,.12)'); gr.addColorStop(1, `rgba(10,14,30,${.5 + night * .15})`); g.fillStyle = gr; g.fillRect(bx - R, by - R, 2 * R, 2 * R);
    gr = g.createLinearGradient(bx, by - R, bx, by + R); gr.addColorStop(0, 'rgba(255,255,255,.14)'); gr.addColorStop(.45, 'rgba(255,255,255,0)'); g.fillStyle = gr; g.fillRect(bx - R, by - R, 2 * R, 2 * R);
    // the sky reflected on top
    g.globalAlpha = .16; g.fillStyle = '#fff'; g.beginPath(); g.ellipse(bx - R * .05, by - R * .62, R * .62, R * .2, 0, 0, 7); g.fill(); g.globalAlpha = 1;
    g.restore();
    // rim
    g.lineWidth = R * .05; gr = g.createLinearGradient(bx - R, by - R, bx + R, by + R);
    gr.addColorStop(0, 'rgba(255,255,255,.75)'); gr.addColorStop(.45, 'rgba(255,255,255,.12)'); gr.addColorStop(1, 'rgba(255,255,255,.35)');
    g.strokeStyle = gr; g.beginPath(); g.arc(bx, by, R * .975, 0, 7); g.stroke();
    g.lineWidth = Math.max(1, R * .012); g.strokeStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.arc(bx, by, R, 0, 7); g.stroke();
    // highlight
    const hx0 = bx - R * .36, hy0 = by - R * .4; gr = g.createRadialGradient(hx0, hy0, 0, hx0, hy0, R * .32);
    gr.addColorStop(0, 'rgba(255,255,255,.95)'); gr.addColorStop(.18, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(hx0, hy0, R * .32, 0, 7); g.fill();
    g.fillStyle = '#fff'; g.beginPath(); g.arc(hx0, hy0, R * .055, 0, 7); g.fill();
    gr = g.createRadialGradient(bx + R * .45, by + R * .5, 0, bx + R * .45, by + R * .5, R * .35); gr.addColorStop(0, 'rgba(255,255,255,.22)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = gr; g.beginPath(); g.arc(bx + R * .45, by + R * .5, R * .35, 0, 7); g.fill();
    return {
      bezel: rgb(ramp(BEZ, t)), shade: rgb(ramp(BEZ2, t)),
      glow: rgb(mixC(hx('#ffb070'), hx('#f0784a'), sst(.4, .6, t)), .55 * Math.exp(-Math.pow((t - .55) / .25, 2))),
    };
  }
  return {resize, draw};
}
