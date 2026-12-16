/**
 * The bar under the phone's region row: which part of the row is in sight, and
 * which regions stand there. A region counts once half of its button shows.
 */
export function visibleShare(buttons, { left, width, total }) {
  const size = Math.min(1, width / total), end = left + width;
  const codes = buttons.filter(b => Math.min(end, b.left + b.width) - Math.max(left, b.left) >= b.width / 2).map(b => b.code);
  return { start: Math.min(1 - size, Math.max(0, left / total)), size, codes };
}
