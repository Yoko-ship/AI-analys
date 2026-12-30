import { dataFetch } from "../../../session/dataFetch.js";

const LIMIT_MS = 15_000;

/** The answer's JSON, or an error with the `status` of the refusal (0: no answer at all). */
export async function readJson(url, { fetcher = dataFetch, ...options } = {}) {
  const limit = new AbortController();
  const timer = setTimeout(() => limit.abort(), LIMIT_MS);
  let response, body = null;
  try {
    response = await fetcher(url, { signal: limit.signal, ...options });
    body = await response.json().catch(() => null);
  } catch (error) {
    throw Object.assign(error, { status: 0 });
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok || !body || body.ok === false) throw Object.assign(new Error(`${url}: ${response.status}`), { status: response.status, body });
  return body;
}

/** One line of answers: a later request makes the earlier one's answer nobody's. */
export function latestOnly() {
  let current = 0;
  return () => {
    const mine = (current += 1);
    return () => mine === current;
  };
}
