/** Rows by one figure; those without it stay at the end whichever way the rest goes. */
export function sortRows(rows, key, direction) {
  const value = (row) => (typeof row[key] === "string" ? row[key] : Number.isFinite(row[key]) ? row[key] : null);
  return [...rows].sort((a, b) => {
    const x = value(a), y = value(b);
    if (x === null || y === null) return (x === null) - (y === null);
    return (typeof x === "string" ? x.localeCompare(y) : x - y) * direction;
  });
}
