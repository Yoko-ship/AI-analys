/**
 * Who sees the catalog's own tools: the screener, monitor, panels and valuation.
 * A local preview opens them without creating a session or granting
 * administrator privileges. Production builds never enable this exception.
 */
export function hasCatalogTools({token, user}, {development=false, hostname=''}={}) {
  return Boolean(token && user?.is_admin)
    || (development && ['localhost', '127.0.0.1', '[::1]'].includes(hostname));
}

/**
 * Who opens the catalog. While the owner keeps it open (catalogue/switches.py)
 * that is every signed-in reader of the website (`canRead`), not a guest; the
 * mobile app keeps it for administrators.
 */
export function canOpenCatalog(session, {open=false, canRead=false, native=false, ...preview}={}) {
  return hasCatalogTools(session, preview) || Boolean(open && canRead && !native);
}
