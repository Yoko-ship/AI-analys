/** The seven steps of the app's map colours: 0 the deepest fall, 3 no move, 6 the strongest rise. */
export function heatStep(percent) {
  if (!Number.isFinite(percent) || Math.abs(percent) <= 0.05) return 3;
  if (percent < 0) return percent <= -10 ? 0 : percent < -1 ? 1 : 2;
  return percent < 2 ? 4 : percent < 5 ? 5 : 6;
}
