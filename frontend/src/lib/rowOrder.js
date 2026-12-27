// The order a reader gives a list: which slot a dragged row is over, and lists put in it.

/** `list` with the item at `from` moved to `to`. */
export function moveTo(list, from, to) {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/**
 * The slot of a row carried `shift` px away from its place. It takes a neighbour's
 * slot once its leading edge passes the neighbour's middle.
 */
export function slotAt(boxes, index, shift) {
  const top = boxes[index].top + shift, bottom = top + boxes[index].height;
  let slot = index;
  while (slot < boxes.length - 1 && bottom > boxes[slot + 1].top + boxes[slot + 1].height / 2) slot += 1;
  if (slot === index) while (slot > 0 && top < boxes[slot - 1].top + boxes[slot - 1].height / 2) slot -= 1;
  return slot;
}

/** `ids` in the order of `wanted`; an id `wanted` does not name keeps its place after them. */
export function sortByIds(ids, wanted) {
  const place = new Map(wanted.map((id, i) => [id, i]));
  return [...ids].sort((a, b) => (place.get(a) ?? wanted.length) - (place.get(b) ?? wanted.length));
}
