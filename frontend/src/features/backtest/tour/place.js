// Where the tour's frame, arrow and tip stand for a block on the screen.
const PAD = 8, EDGE = 12, ARROW = 44, GAP = 58, HEADER = 64;

/**
 * `target`, `sheet`: rectangles on the screen; `tip`, `screen`: { width, height }.
 * The tip goes under the block, over it or beside it, wherever there is room for it whole;
 * where there is none it takes the freer end of the screen and the frame gives way to it.
 */
export function placeTip(target, tip, screen, { sheet = null } = {}) {
  const from = sheet ? sheet.top : target.top >= HEADER ? 4 : HEADER + 4;
  let top = Math.min(screen.height - 24, Math.max(from, target.top - PAD));
  let bottom = Math.max(top + 20, Math.min(screen.height - 4, target.bottom + PAD));
  const left = Math.min(screen.width - tip.width - EDGE, Math.max(EDGE, target.left + target.width / 2 - tip.width / 2));
  const arrowLeft = Math.min(screen.width - ARROW - 6, Math.max(6, target.left + Math.min(target.width / 2, 140) - ARROW / 2));
  const need = tip.height + GAP + EDGE;
  const done = (tipAt, arrowAt) => ({
    hole: { left: target.left - PAD, top, width: target.width + PAD * 2, height: bottom - top }, tip: tipAt, arrow: arrowAt,
  });
  const under = () => done({ left, top: bottom + GAP }, { left: arrowLeft, top: bottom + PAD, transform: "rotate(180deg)" });
  const over = () => done({ left, top: top - tip.height - GAP }, { left: arrowLeft, top: top - ARROW - PAD, transform: "none" });
  if (screen.height - bottom >= need) return under();
  if (top >= need) return over();
  const beside = Math.max(EDGE, Math.min(screen.height - tip.height - EDGE, target.top));
  if (screen.width - target.right >= tip.width + GAP + EDGE) return done({ left: target.right + GAP + 2, top: beside }, { left: target.right + 10, top: Math.max(EDGE, target.top + 20), transform: "rotate(90deg)" });
  if (target.left >= tip.width + GAP + EDGE) return done({ left: target.left - tip.width - GAP - 2, top: beside }, { left: target.left - ARROW - 10, top: Math.max(EDGE, target.top + 20), transform: "rotate(-90deg)" });
  bottom = Math.min(bottom, Math.max(top + 20, screen.height - need));
  if (screen.height - bottom >= need) return under();
  top = Math.max(top, Math.min(bottom - 20, need));
  return over();
}
