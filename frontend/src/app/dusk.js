// «Сумерки», the change of theme: the night comes down over the whole window from the
// top, and lifts again on the way to day. The browser keeps a picture of the page in
// the old theme while the page itself changes (View Transitions); dusk.css moves the
// edge between the two. Where it cannot, the silk of silk.js covers the change.
import './dusk.css';
import { drawSilk, holdColours, still } from './silk.js';

const CLASSES = ['theme-dusk', 'theme-dusk-lifts'];
// What the reader does next matters more than the picture: it gives way at once.
const INPUTS = ['pointerdown', 'keydown', 'wheel'];
const PRESS = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'];
const FOCUSABLE = 'a[href], button, input, select, textarea, [tabindex], [contenteditable]';

let latest = null;
let release = null;

// While the picture stands the browser gives a press to the root element instead of what
// is drawn there. This hands every event of that press on, once, to the control under it.
// An event that finds its control by itself (a finger's click does) is left alone.
function passPress(down) {
  release?.();
  const root = document.documentElement;
  const pass = event => {
    if (!event.isTrusted) return;
    if (event.type === 'click') release();
    const under = event.target === root ? document.elementFromPoint(event.clientX, event.clientY) : null;
    if (!under || under === root) return;
    event.stopImmediatePropagation();
    if (!under.dispatchEvent(new event.constructor(event.type, event))) event.preventDefault();
    else if (event.type === 'mousedown') {
      const field = under.closest(FOCUSABLE);
      if (field) { event.preventDefault(); field.focus({ preventScroll: true }); }
    }
  };
  release = () => { PRESS.forEach(name => window.removeEventListener(name, pass, true)); release = null; };
  PRESS.forEach(name => window.addEventListener(name, pass, true));
  pass(down); // under way already, so it does not reach a listener added now
}

/** Runs `turn`, which changes the page to the dark theme or back, under the nightfall. */
export function drawDusk(turn, dark) {
  if (still() || !document.startViewTransition) { drawSilk(turn); return; }
  const root = document.documentElement;
  const run = latest = {};
  let turned = false, transition = null;
  const change = () => {
    if (turned) return;
    turned = true;
    holdColours(turn);
  };
  const skip = () => transition?.skipTransition();
  const giveWay = event => {
    if (!event.isTrusted) return;
    skip();
    if (event.type === 'pointerdown') passPress(event);
  };
  const settle = () => {
    INPUTS.forEach(name => window.removeEventListener(name, giveWay, true));
    // A change that starts while another runs takes over its classes.
    if (latest === run) root.classList.remove(...CLASSES);
  };
  root.classList.add('theme-dusk');
  root.classList.toggle('theme-dusk-lifts', !dark);
  try {
    transition = document.startViewTransition(() => {
      const before = root.dataset.theme;
      change();
      // Pressed twice before anything was drawn: there is no other theme to show.
      if (root.dataset.theme === before) skip();
    });
    INPUTS.forEach(name => window.addEventListener(name, giveWay, { capture: true, passive: true }));
    transition.ready.catch(() => {}); // refused when the picture is skipped
    transition.finished.then(settle, settle);
  } catch {
    settle();
    change();
  }
}
