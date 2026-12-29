// Every change of theme (acceptance of 25.12.2026, А.3): a silk cloth in the colours of
// the next theme covers the screen, the theme changes under it, and the cloth dissolves.
// silk.css gives the colours; they are the cloth's own, since the page's change halfway.
import './silk.css';

const LENGTH = 1150;
const FALL = LENGTH * .32;
const HELD = LENGTH * .1;
const TURN = 420;

// Four wide waves across a 1600 by 1000 scene: a crest line and a lower edge that runs
// nearer to it and further away, as a fold does. Drawn once, blurred; only the scene moves.
const WAVES = [
  ['violet', 'M-100 190C240 30 520 300 880 170S1400 20 1700 110V210C1420 150 1180 400 880 330S260 180-100 330Z'],
  ['gold', 'M-100 430C200 250 480 540 820 390S1360 220 1700 330V400C1380 330 1120 600 820 540S220 400-100 560Z'],
  ['violet', 'M-100 660C260 520 560 760 920 610S1420 480 1700 560V680C1440 610 1200 820 920 760S280 650-100 800Z'],
  ['gold', 'M-100 890C220 740 540 980 900 830S1440 720 1700 790V880C1420 830 1200 1040 900 980S260 880-100 1010Z'],
];
const SCENE = `<svg viewBox="0 0 1600 1000" preserveAspectRatio="none" focusable="false"><defs>
  ${['gold', 'violet'].map(name => `<linearGradient id="silk-${name}" class="silk-${name}" x1="0" y1="0" x2="1" y2=".35"><stop offset="0"/><stop offset=".3"/><stop offset=".55"/><stop offset=".8"/><stop offset="1"/></linearGradient>`).join('')}
  <filter id="silk-soft" x="-5%" y="-10%" width="110%" height="120%"><feGaussianBlur stdDeviation="18"/></filter></defs>
  <g filter="url(#silk-soft)">${WAVES.map(([name, d]) => `<path fill="url(#silk-${name})" d="${d}"/>`).join('')}</g></svg>`;

let shown = null;

/** Whether the theme must change without any movement. */
const still = () => document.hidden || !Element.prototype.animate
  || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Runs `turn` with every colour held: one that eases on its own would still be on its
 * way when the page is shown again. */
function holdColours(turn) {
  const root = document.documentElement;
  root.classList.add('theme-turning');
  turn();
  requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-turning')));
}

function weave(dark) {
  const cloth = document.createElement('div');
  cloth.className = `silk ${dark ? 'is-night' : 'is-day'}`;
  cloth.setAttribute('aria-hidden', 'true');
  cloth.innerHTML = SCENE;
  document.body.append(cloth);
  return cloth;
}

/**
 * Runs `turn`, which changes the page to the dark theme or back, while the cloth hides
 * the screen. A second change asked for before the
 * first has happened replaces it, so the reader gets the last theme they chose under
 * the same cloth. Without motion the theme simply changes.
 */
export function drawSilk(turn, dark) {
  if (still()) { shown?.finish(); turn(); return; }
  if (shown?.waiting) { shown.turn = turn; return; }
  shown?.finish();
  const cloth = weave(dark);
  const fade = (from, to, duration) => cloth.animate([{ opacity: from }, { opacity: to }], { duration, easing: 'linear', fill: 'both' });
  cloth.firstElementChild.animate(
    [{ transform: 'translate(-5%, 3%) rotate(-3deg)' }, { transform: 'translate(5%, -3%) rotate(2deg)' }],
    { duration: LENGTH * 1.2, easing: 'linear', fill: 'both' });
  const run = { waiting: true, turn };
  const change = () => {
    if (!run.waiting) return;
    run.waiting = false;
    holdColours(run.turn);
  };
  run.finish = () => { change(); cloth.remove(); if (shown === run) shown = null; };
  // The page changes only once the cloth has covered it, however slow the frames are,
  // and the cloth lifts only from a page already redrawn.
  fade(0, 1, FALL).finished.then(() => setTimeout(() => {
    if (!cloth.isConnected) return;
    change();
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (cloth.isConnected) fade(1, 0, LENGTH - FALL - HELD).finished.then(run.finish, () => {});
    }));
  }, TURN - FALL), () => {});
  shown = run;
}
