// The home page's scroll scene: the photo drifts and draws back, and
// three texts take turns over it. Pure arithmetic here; useLandingScene applies it.

const clamp = (value, low = 0, high = 1) => Math.min(high, Math.max(low, value));

// Where along the opening each text takes over. The switch itself is a short
// timed transition, so no scroll position rests between two texts.
const TAKES_OVER = [0, 0.14, 0.54];
export const PANELS = ['a', 'b', 'c'];
// A spot well inside each text's stretch, for a reader who arrives by keyboard.
export const PANEL_SPOT = { a: 0, b: 0.32, c: 0.78 };

export function panelAt(progress) {
  return PANELS[TAKES_OVER.filter(start => progress >= start).length - 1] || PANELS[0];
}

/** Whether every text fits between the header and the foot of the window. If one
 *  does not, the texts follow one another down the page instead. */
export function fits({ view, header, texts }) {
  return texts.every(({ height, below }) => header + 12 + height + below <= view);
}

/** Everything the scroll position decides, from measurements taken beforehand. */
export function sceneAt(scroll, m) {
  const run = m.storyHeight - m.stageHeight;
  return {
    p: run > 0 ? clamp((scroll - m.storyTop) / run) : 0,
    q: m.afterHeight > 0 ? clamp((scroll + m.view - m.afterTop) / m.afterHeight) : 0,
    dim: 0.8 * clamp((scroll + m.view - m.afterTop) / (0.7 * m.view || 1)),
    stamp: clamp((scroll + m.view - m.stampTop) / (m.stampHeight + m.view || 1)),
  };
}

/** One step of the smoothing that makes movement trail the wheel or the finger. */
export function approach(current, target, elapsed, seconds) {
  const next = target + (current - target) * Math.exp(-elapsed / (seconds * 250));
  return Math.abs(next - target) < 0.0004 ? target : next;
}

// The photo draws back from 1.14 to 1 over the opening (acceptance of 25.12.2026, В.3).
// At 1 it reaches only 4.8% of the window below its foot, so the drift stays within that.
export const NEAR = 1.14;
export function photoTransform({ p, q, intro = 1, x = 0, y = 0 }) {
  const left = (-x * 18).toFixed(1), top = (y * 12 - p * 14 - q * 6).toFixed(1);
  const scale = (NEAR + 0.04 * (1 - intro) - (NEAR - 1) * p).toFixed(4);
  return `translate(-50%, -50%) translate3d(${left}px, ${top}px, 0) scale(${scale})`;
}

export function stampTransform(progress) {
  return `translate3d(0, ${(50 - 100 * progress).toFixed(1)}px, 0) rotate(${(-8 + 6 * progress).toFixed(2)}deg)`;
}

/** The camera's first step back: 2.6 s after a 0.1 s pause, easing out. */
export function introAt(milliseconds) {
  return 1 - (1 - clamp((milliseconds - 100) / 2600)) ** 4;
}
