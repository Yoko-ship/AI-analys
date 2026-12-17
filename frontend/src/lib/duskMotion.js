// How the glass ball of the theme switch moves. Positions run from 0 (noon, the
// light theme) to 1 (midnight, the dark one); speeds are tracks per second.
const FRICTION = 2.6; // a ball let go at speed v rolls v / FRICTION further
const BOUNCE = 0.32;
const FASTEST = 3.5; // a harder throw would bounce back over the horizon
const PERIOD_ENDS = [0.06, 0.3, 0.42, 0.52, 0.62, 0.8, 0.96];

export const rest = (dark) => ({ at: dark ? 1 : 0, v: 0, to: dark ? 1 : 0 });

/** Lets the ball go at speed v: it ends at noon or midnight, never in between. */
export function release(motion, v) {
  const speed = Math.max(-FASTEST, Math.min(FASTEST, v));
  motion.to = motion.at + speed / FRICTION > 0.5 ? 1 : 0;
  const needed = (motion.to - motion.at) * FRICTION;
  motion.v = speed * needed > 0 && Math.abs(speed) > Math.abs(needed) ? speed : needed;
  return motion;
}

const RECENT = 90; // ms of a drag that say how fast the ball was going

/** Speed at the moment of letting go, from the drag's [time, position] points. */
export function throwSpeed(trail, now) {
  const last = trail.length - 1;
  if (last < 1 || now - trail[last][0] > RECENT) return 0; // held still first
  // A busy phone may report one late point for the whole drag: measure from the one before it.
  const first = trail[Math.min(last - 1, trail.findIndex(([time]) => now - time <= RECENT))];
  const seconds = (now - first[0]) / 1000;
  return seconds > 0 ? (trail[last][1] - first[1]) / seconds : 0;
}

/** A press: to the other end, also while it is still rolling. */
export function toggle(motion) {
  motion.to = motion.to ? 0 : 1;
  motion.v = (motion.to - motion.at) * FRICTION;
  return motion;
}

export function step(motion, dt) {
  motion.at += motion.v * dt;
  motion.v *= Math.exp(-FRICTION * dt);
  if (motion.at < 0 || motion.at > 1) {
    motion.at = motion.at < 0 ? 0 : 1;
    motion.v *= -BOUNCE;
  }
  const left = motion.to - motion.at;
  if (Math.abs(left) < 0.004 && Math.abs(motion.v) < 0.02) { motion.at = motion.to; motion.v = 0; }
  else if (Math.abs(motion.v) < 0.08 && motion.v / Math.sign(left || 1) < Math.abs(left) * FRICTION * 0.9) motion.v = left * FRICTION;
  return motion;
}

/** The theme at this position; the gap keeps a ball held at the horizon from flickering. */
export const isDark = (at, dark) => at > (dark ? 0.46 : 0.54);

/** Index of the time of day, noon (0) to midnight (7). */
export const periodOf = (at) => PERIOD_ENDS.filter((end) => at >= end).length;
