/** What to tell the reader about a failed request. The browser reports a lost connection
 *  as a TypeError with its own English text («Failed to fetch»), which is never shown. */
export function failureText(error, fallback) {
  return error instanceof TypeError || !error?.message ? fallback : error.message;
}
