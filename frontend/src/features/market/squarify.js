// Bruls/Huizing/van Wijk squarified treemap. Every returned rectangle keeps
// its item's exact proportional area while avoiding unreadable long slivers.
function heatmapWorst(row, length) {
  const sum = row.reduce((total, item) => total + item.area, 0);
  if (sum <= 0) return Infinity;
  let max = -Infinity;
  let min = Infinity;
  row.forEach((item) => {
    max = Math.max(max, item.area);
    min = Math.min(min, item.area);
  });
  const sumSquared = sum * sum;
  const lengthSquared = length * length;
  return Math.max((lengthSquared * max) / sumSquared, sumSquared / (lengthSquared * min));
}

export function squarifyTreemap(items, x, y, width, height) {
  const output = [];
  const total = items.reduce((sum, item) => sum + item.value, 0);
  if (total <= 0 || width <= 0 || height <= 0) return output;
  const scale = (width * height) / total;
  const data = items.map((item) => ({ ...item, area: item.value * scale }));
  let rect = { x, y, w: width, h: height };
  let index = 0;
  while (index < data.length) {
    const length = Math.min(rect.w, rect.h);
    let row = [data[index]];
    let next = index + 1;
    while (next < data.length) {
      const candidate = row.concat(data[next]);
      if (heatmapWorst(candidate, length) <= heatmapWorst(row, length)) {
        row = candidate;
        next += 1;
      } else break;
    }
    const rowArea = row.reduce((sum, item) => sum + item.area, 0);
    if (rect.w <= rect.h) {
      const rowHeight = rowArea / rect.w;
      let cursorX = rect.x;
      row.forEach((item) => {
        const itemWidth = item.area / rowHeight;
        output.push({ ...item, x: cursorX, y: rect.y, w: itemWidth, h: rowHeight });
        cursorX += itemWidth;
      });
      rect = { x: rect.x, y: rect.y + rowHeight, w: rect.w, h: rect.h - rowHeight };
    } else {
      const rowWidth = rowArea / rect.h;
      let cursorY = rect.y;
      row.forEach((item) => {
        const itemHeight = item.area / rowWidth;
        output.push({ ...item, x: rect.x, y: cursorY, w: rowWidth, h: itemHeight });
        cursorY += itemHeight;
      });
      rect = { x: rect.x + rowWidth, y: rect.y, w: rect.w - rowWidth, h: rect.h };
    }
    index = next;
  }
  return output;
}
