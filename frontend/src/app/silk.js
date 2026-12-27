// The change of theme (acceptance of 25.12.2026, А.3): a silk cloth covers the
// screen, the theme changes under it, and the cloth dissolves. silk.css draws it.
import './silk.css';

const LENGTH = 1150;
const FALL = LENGTH * .32;
const HELD = LENGTH * .1;
const TURN = 420;
const FOLDS = 4;

let shown = null;

const still = () => document.hidden || !Element.prototype.animate
  || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function weave() {
  const cloth = document.createElement('div');
  cloth.className = 'silk';
  cloth.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < FOLDS; i++) cloth.append(document.createElement('i'));
  document.body.append(cloth);
  return cloth;
}

/**
 * Runs `turn` while the cloth hides the screen. A second change asked for before the
 * first has happened replaces it, so the reader gets the last theme they chose under
 * the same cloth. Without motion the theme simply changes.
 */
export function drawSilk(turn) {
  if (still()) { shown?.finish(); turn(); return; }
  if (shown?.waiting) { shown.turn = turn; return; }
  shown?.finish();
  const cloth = weave();
  const fade = (from, to, duration) => cloth.animate([{ opacity: from }, { opacity: to }], { duration, easing: 'linear', fill: 'both' });
  [...cloth.children].forEach((fold, i) => fold.animate(
    [{ transform: 'translateX(-12%) rotate(-7deg)' }, { transform: 'translateX(12%) rotate(5deg)' }],
    { duration: LENGTH + i * 80, easing: 'linear', fill: 'both' }));
  const run = { waiting: true, turn };
  const change = () => {
    if (!run.waiting) return;
    run.waiting = false;
    // Colours that ease on their own would still be on their way when the cloth lifts.
    const root = document.documentElement;
    root.classList.add('theme-turning');
    run.turn();
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('theme-turning')));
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
