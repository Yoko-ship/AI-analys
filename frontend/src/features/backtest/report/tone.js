/** The colour of a figure; one that is written as nothing has none. */
export const tone = (value) => (!Number.isFinite(value) || Math.abs(value) < 0.05 ? "" : value > 0 ? "is-up" : "is-down");
