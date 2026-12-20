import { TOKEN_KEY } from './session.js';
import { sharedReads } from './sharedReads.js';

/** Send credentials only to this site's API, including older data readers. */
export async function dataFetch(input, options = {}) {
  const base = globalThis.location?.origin || 'http://localhost';
  const url = new URL(input instanceof Request ? input.url : input, base);
  if (url.origin !== base || !url.pathname.startsWith('/api/')) return globalThis.fetch(input, options);
  const headers = new Headers(options.headers || (input instanceof Request ? input.headers : undefined));
  const token = globalThis.localStorage?.getItem(TOKEN_KEY) || globalThis.sessionStorage?.getItem(TOKEN_KEY);
  if (token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
  const response = await sharedReads.fetch(input instanceof Request ? input : url.href, { ...options, headers, cache: 'no-store' });
  if (response.status === 401 && token && headers.get('Authorization') === `Bearer ${token}`) {
    globalThis.dispatchEvent?.(new CustomEvent('uz-session-expired', { detail: token }));
  }
  return response;
}
