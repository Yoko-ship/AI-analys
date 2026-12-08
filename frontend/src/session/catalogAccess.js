// A local preview opens the catalog UI without creating a session or granting
// administrator privileges. Production builds never enable this exception.
export function canOpenCatalog({token, user}, {development=false, hostname=''}={}) {
  return Boolean(token && user?.is_admin)
    || (development && ['localhost', '127.0.0.1', '[::1]'].includes(hostname));
}
