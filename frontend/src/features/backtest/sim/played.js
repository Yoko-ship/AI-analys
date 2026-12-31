/** The share a game is played on, or null when it is a secret, or was until its end. */
export const playedOf = (game) => (game.hidden ? null : game.security?.ticker ?? game.setup.ticker ?? null);
