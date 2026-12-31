// The website and the mobile app read market data without an account
// (uzstock-mobile DECISIONS.md D-19). Either asks the server for a guest pass
// at the first read that needs one, keeps it, and sends it with the data reads
// of someone who is not signed in. When the server refuses passes, both go
// back to asking everyone to sign in.
export const GUEST_PASS_KEY = "uz_app_guest_pass";
const PASS_HEADER = "X-App-Guest";
const RENEW_BEFORE_MS = 86_400_000;
// The server has no guest access, or it is turned off. Anything else (no
// connection, 429, 5xx) is temporary and leaves reading open to ask again.
const REFUSED = new Set([401, 403, 404, 405, 410]);
// What the server answers to anyone: these reads need no pass and ask for none.
const OPEN_PATHS = /^\/api\/(auth\/|campaigns\/|landing$|config$)/;
const WRAPPED = Symbol.for("uzstock.guestAccess");

// Screens that show market data only. A screen missing from this list asks for
// an account, so a new personal one is never opened by accident.
const GUEST_VIEWS = new Set(["market", "heatmap", "issuers", "company", "chart", "bond", "companyCompare",
  "bankfx", "news", "newsArticle", "announcementArticle", "feedback", "backtest"]);

export function guestView(view) {
  return GUEST_VIEWS.has(view);
}

// Pages with no data behind them: they open even when the server gives no passes.
const OPEN_VIEWS = new Set(["privacy", "accountDeletion"]);

export function openView(view) {
  return OPEN_VIEWS.has(view);
}

export function createGuestAccess({ storage, fetcher, now = Date.now }) {
  const listeners = new Set();
  let status = "open";
  let pending = null;
  let current = null;
  try {
    const stored = JSON.parse(storage.getItem(GUEST_PASS_KEY) || "null");
    if (stored?.pass) current = stored;
  } catch { /* blocked storage or a damaged entry: ask for a new pass */ }

  function keep(next) {
    current = next;
    try {
      if (next) storage.setItem(GUEST_PASS_KEY, JSON.stringify(next));
      else storage.removeItem(GUEST_PASS_KEY);
    } catch { /* the pass still works for this run */ }
  }

  function close() {
    keep(null);
    status = "closed";
    for (const listener of listeners) listener();
  }

  async function request() {
    try {
      const response = await fetcher("/api/app/guest", { method: "POST", cache: "no-store" });
      if (REFUSED.has(response.status)) close();
      if (!response.ok) return null;
      const data = await response.json();
      if (!data?.pass) return null;
      keep({ pass: data.pass, expires_at: data.expires_at });
      return data.pass;
    } catch {
      return null;
    }
  }

  return {
    getSnapshot: () => status,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    /** A pass to send, or null. `rejected` is one the server just refused. */
    async pass(rejected = null) {
      if (status === "closed") return null;
      if (current && current.pass !== rejected && current.expires_at * 1000 - now() > RENEW_BEFORE_MS) return current.pass;
      // Reads that start together share one request.
      pending ||= request().finally(() => { pending = null; });
      return pending;
    },
  };
}

/** True for a read of members' data that carries no account session. */
function isGuestRead(input, init, win) {
  const request = typeof Request !== "undefined" && input instanceof Request ? input : null;
  const method = String(init?.method || request?.method || "GET").toUpperCase();
  if (method !== "GET" && method !== "HEAD") return false;
  if (new Headers(init?.headers || request?.headers).has("Authorization")) return false;
  let url;
  try {
    url = new URL(request ? request.url : String(input), win.location.href);
  } catch {
    return false;
  }
  return url.origin === win.location.origin && url.pathname.startsWith("/api/") && !OPEN_PATHS.test(url.pathname);
}

/** Adds the pass to guest reads; idempotent. Install after installServerOrigin. */
export function installGuestAccess(win = globalThis, guest = appGuest) {
  if (win.fetch[WRAPPED]) return;
  const send = win.fetch.bind(win);
  const withPass = (input, init, pass) => {
    const headers = new Headers(init?.headers || (typeof Request !== "undefined" && input instanceof Request ? input.headers : undefined));
    headers.set(PASS_HEADER, pass);
    return send(input, { ...init, headers });
  };
  const guestFetch = async (input, init) => {
    if (!isGuestRead(input, init, win)) return send(input, init);
    const pass = await guest.pass();
    if (!pass) return send(input, init);
    const response = await withPass(input, init, pass);
    if (response.status !== 401 || response.headers.get(PASS_HEADER) !== "renew") return response;
    const renewed = await guest.pass(pass);
    return renewed ? withPass(input, init, renewed) : response;
  };
  guestFetch[WRAPPED] = true;
  win.fetch = guestFetch;
}

/** The page's one guest access. */
export const appGuest = createGuestAccess({ storage: globalThis.localStorage, fetcher: (...args) => globalThis.fetch(...args) });
