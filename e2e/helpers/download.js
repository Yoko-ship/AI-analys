/** A download's bytes, wherever the browser runs: a remote one has no local path to read. */
export async function readDownloadBytes(pendingDownload) {
  const download = await pendingDownload;
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
}

export async function readDownload(pendingDownload) {
  return (await readDownloadBytes(pendingDownload)).toString('utf8');
}

/** The rows of a file of the site, separated by «;» or, in English, by «,»; quoted cells may hold either. */
export function csvRows(text, separator = ';') {
  const rows = [[]];
  let cell = '', quoted = false;
  const body = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  for (let i = 0; i < body.length; i += 1) {
    const c = body[i];
    if (c === '"') { if (quoted && body[i + 1] === '"') { cell += c; i += 1; } else quoted = !quoted; }
    else if (!quoted && (c === separator || c === '\n')) { rows.at(-1).push(cell); cell = ''; if (c === '\n') rows.push([]); }
    else cell += c;
  }
  rows.at(-1).push(cell);
  return rows;
}
