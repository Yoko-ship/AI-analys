import test from 'node:test';
import assert from 'node:assert/strict';
import {readdirSync, readFileSync} from 'node:fs';
import {Readable} from 'node:stream';
import {readDownload, readDownloadBytes} from '../e2e/helpers/download.js';

test('CSV assertions read remote browser downloads without a local path', async () => {
  const csv = '\ufeffTicker,"ROE, %"\r\nHMKB,"25,43"\r\nUTHK,—\r\n';
  const bytes = Buffer.from(csv);
  const remote = {
    path() { throw new Error('Path is not available when connecting remotely. Use saveAs() to save a local copy.'); },
    async createReadStream() {
      // Split inside the UTF-8 em dash to check decoding across stream chunks.
      const split = bytes.indexOf(Buffer.from('—')) + 1;
      return Readable.from([bytes.subarray(0, split), bytes.subarray(split)]);
    },
  };
  assert.equal(await readDownload(Promise.resolve(remote)), csv);
  assert.equal(await readDownload(remote), csv);
});

test('failed download streams fail CSV verification', async () => {
  await assert.rejects(readDownload({async createReadStream() {
    return Readable.from((async function* () {
      yield Buffer.from('partial');
      throw new Error('Download interrupted');
    })());
  }}), /Download interrupted/);
});

test('a remote workbook or image download keeps every byte', async () => {
  // Not valid UTF-8: read as text, a ZIP or JPEG would come back damaged.
  const bytes = Buffer.from([0x50, 0x4b, 3, 4, 0xff, 0xd8, 0xff, 0x00, 0x80]);
  const remote = {async createReadStream() { return Readable.from([bytes.subarray(0, 5), bytes.subarray(5)]); }};
  assert.deepEqual(await readDownloadBytes(Promise.resolve(remote)), bytes);
});

test('no browser spec needs a download on the local disk', () => {
  // download.path() throws as soon as the browser runs on another host.
  const root = new URL('../e2e/', import.meta.url);
  const local = readdirSync(root, {recursive: true}).map(String).filter(name => name.endsWith('.js'))
    .filter(name => /\.path\(\s*\)/.test(readFileSync(new URL(name.replaceAll('\\', '/'), root), 'utf8')));
  assert.deepEqual(local, []);
});
