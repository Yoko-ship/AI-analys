import { useCallback, useEffect, useRef, useState } from "react";

async function readJson(apiFetch, path, options) {
  const res = await apiFetch(path, options);
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new Error(typeof data?.detail === "string" ? data.detail : `HTTP ${res.status}`);
  return data || {};
}

/** Stories whose region needs a look, and an editor's corrections to them. */
export function useNewsRegions(apiFetch) {
  const [items, setItems] = useState(null);
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(null);
  // A slow first answer must not replace the results of a later search.
  const asked = useRef(0);
  useEffect(() => {
    const turn = ++asked.current;
    setItems(null);
    setError("");
    readJson(apiFetch, `/api/admin/news/regions${query ? `?q=${encodeURIComponent(query)}` : ""}`)
      .then(data => { if (turn === asked.current) setItems(data.items || []); })
      .catch(e => { if (turn === asked.current) { setItems([]); setError(String(e.message || e)); } });
    return () => { asked.current += 1; };
  }, [apiFetch, query]);
  // `regions`: a list of codes, [] for the whole country, null to take a correction back.
  const save = useCallback(async (id, regions) => {
    setSaving(id);
    setError("");
    try {
      const { item } = await readJson(apiFetch, `/api/admin/news/${id}/regions`, { method: "PUT", body: JSON.stringify({ regions }) });
      setItems(list => list && list.map(old => old.id === id ? item : old));
      return true;
    } catch (e) {
      setError(String(e.message || e));
      return false;
    } finally {
      setSaving(null);
    }
  }, [apiFetch]);
  return { items, query, search: setQuery, error, saving, save };
}
