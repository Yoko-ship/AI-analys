import { dataFetch } from './dataFetch.js';

export async function downloadFile(path, fallbackName, fetcher = dataFetch, { open = false } = {}) {
  const viewer = open ? window.open('about:blank', '_blank') : null;
  if (viewer) viewer.opener = null;
  let response, blob;
  try {
    response = await fetcher(path);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    blob = await response.blob();
  } catch (error) {
    viewer?.close();
    throw error;
  }
  save(response, blob, fallbackName, viewer);
}

/** The file of an answer already in hand: for a route that first says it is preparing it (202). */
export async function saveResponse(response, fallbackName) {
  save(response, await response.blob(), fallbackName);
}

function save(response, blob, fallbackName, viewer = null) {
  const disposition = response.headers.get('Content-Disposition') || '';
  const name = disposition.match(/filename="([^"]+)"/)?.[1] || fallbackName;
  const url = URL.createObjectURL(blob);
  if (viewer) {
    viewer.location.replace(url);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return;
  }
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
