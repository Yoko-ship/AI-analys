// Reads back a workbook the site made, as a spreadsheet program would: the ZIP's
// directory, the shared strings, and each cell with its value and its style.
export function readWorkbook(bytes) {
  const buffer = Buffer.from(bytes), files = {};
  const end = buffer.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  if (end < 0) throw new Error('Not a workbook: ' + buffer.subarray(0, 60).toString('utf8'));
  let at = buffer.readUInt32LE(end + 16);
  for (let i = buffer.readUInt16LE(end + 10); i > 0; i--) {
    const size = buffer.readUInt32LE(at + 20), nameLength = buffer.readUInt16LE(at + 28);
    const local = buffer.readUInt32LE(at + 42), name = buffer.toString('utf8', at + 46, at + 46 + nameLength);
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    files[name] = buffer.toString('utf8', start, start + size);
    at += 46 + nameLength + buffer.readUInt16LE(at + 30) + buffer.readUInt16LE(at + 32);
  }
  const plain = text => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const sheet = files['xl/worksheets/sheet1.xml'], styles = files['xl/styles.xml'];
  const strings = [...files['xl/sharedStrings.xml'].matchAll(/<si><t[^>]*>([^<]*)<\/t><\/si>/g)].map(m => plain(m[1]));
  const formats = Object.fromEntries([...styles.matchAll(/<numFmt numFmtId="(\d+)" formatCode="([^"]*)"/g)].map(m => [m[1], plain(m[2])]));
  const xfs = [...styles.split('<cellXfs')[1].split('</cellXfs>')[0].matchAll(/<xf numFmtId="(\d+)" fontId="(\d+)" fillId="(\d+)"/g)]
    .map(m => ({ format: formats[m[1]] || 'General', font: m[2], fill: m[3] }));
  const rows = [...sheet.matchAll(/<row r="(\d+)"[^>]*>(.*?)<\/row>/g)].map(row => [...row[2].matchAll(/<c r="([A-Z]+)\d+" s="(\d+)"(?: t="(s)")?(?:\/>|><v>([^<]*)<\/v><\/c>)/g)]
    .map(([, column, style, shared, value]) => ({ column, value: value === undefined ? null : shared ? strings[+value] : Number(value), ...xfs[+style] })));
  return { files, sheet, rows, values: rows.map(row => row.map(cell => cell.value)) };
}
