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
