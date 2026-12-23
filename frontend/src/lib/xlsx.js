/**
 * A table as a styled Excel workbook, made in the browser.
 *
 * It looks like the workbooks the server makes (financial_columns/table_export.py):
 * a title, the table's context, a dark heading that stays in view, striped rows;
 * the notes go under the table.
 * An .xlsx is a ZIP of XML parts; the parts here are small, so they are stored
 * uncompressed and no library is needed.
 */
import { saveFile } from "./saveFile.js";

const INK = "172A46", STRIPE = "F1F4F8", LINE = "DDE3EC", OWN = "D6E6F8", BAND = "E1E7F0", FLAG = "FFF0C2";
const TITLE_SIZE = 16, TEXT_SIZE = 11;
const NARROW = 10, WIDE = 48, ROW_HEIGHT = 20, LINE_HEIGHT = 15;
// A table this short prints on one page with its notes and stays readable; a longer one takes the pages it needs.
const ONE_PAGE_ROWS = 25;

// XML 1.0 has no way to write the control characters removed here.
const xml = value => String(value)
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
  .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const letter = index => (index >= 26 ? letter(Math.floor(index / 26) - 1) : "") + String.fromCharCode(65 + index % 26);
/** Excel counts days from 30 December 1899. */
const dayNumber = iso => (Date.parse(`${iso.slice(0, 10)}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / 864e5;

/** Decimals of an amount column: as many as its smallest amount needs, like the page's own amounts. */
export function amountDigits(values) {
  const sizes = values.filter(v => Number.isFinite(v) && v !== 0).map(Math.abs);
  const least = Math.min(...sizes);
  return !sizes.length || least >= 100 ? 0 : least >= 10 ? 1 : 2;
}

/** A tab's name without what Excel forbids there, cut after a whole word to its 31 characters. */
function sheetName(text) {
  const name = text.replace(/[[\]:*?/\\]/g, " ").replace(/\s+/g, " ").trim();
  const cut = name.length <= 31 ? name : name.slice(0, 32).replace(/\s+\S*$/, "").slice(0, 31);
  return cut.replace(/^[\s']+|[\s'·,-]+$/g, "") || "UZStock";
}

/** Collects the distinct cell looks; Excel keeps them in one list and cells point into it. */
function styleBook() {
  const fonts = [], fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'], formats = [], looks = [];
  const place = (list, item) => { const at = list.indexOf(item); return at >= 0 ? at : list.push(item) - 1; };
  const look = ({ size = TEXT_SIZE, bold = false, color = INK, fill = null, line = false, format = null, align = "left", wrap = false } = {}) => {
    const font = place(fonts, `<font>${bold ? "<b/>" : ""}<sz val="${size}"/><color rgb="FF${color}"/><name val="Calibri"/><family val="2"/></font>`);
    const paint = fill ? place(fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const number = format ? 164 + place(formats, format) : 0;
    return place(looks, `<xf numFmtId="${number}" fontId="${font}" fillId="${paint}" borderId="${line ? 1 : 0}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="${align}" vertical="center"${line && align !== "center" ? ' indent="1"' : ""}${wrap ? ' wrapText="1"' : ""}/></xf>`);
  };
  look(); // The first look is the workbook's default.
  const list = (tag, items) => `<${tag} count="${items.length}">${items.join("")}</${tag}>`;
  const none = "<left/><right/><top/>";
  const part = () => `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${
    formats.length ? list("numFmts", formats.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${xml(f)}"/>`)) : ""}${
    list("fonts", fonts)}${list("fills", fills)}${
    list("borders", [`<border>${none}<bottom/><diagonal/></border>`, `<border>${none}<bottom style="hair"><color rgb="FF${LINE}"/></bottom><diagonal/></border>`])}${
    list("cellStyleXfs", ['<xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>'])}${list("cellXfs", looks)}${
    list("cellStyles", ['<cellStyle name="Normal" xfId="0" builtinId="0"/>'])}</styleSheet>`;
  return { look, part };
}

const numberFormat = digits => { const p = "#,##0" + (digits ? "." + "0".repeat(digits) : ""); return `${p};[Red]-${p};0`; };
/** An amount too small for its column reads «0», as on the page, never «-0,00». */
const vanishes = (value, digits) => value !== 0 && Number(value.toFixed(digits)) === 0;
const valueOf = cell => cell !== null && typeof cell === "object" ? cell.value : cell;
const lines = (text, width) => String(text).split("\n").reduce((n, line) => n + Math.max(1, Math.ceil(line.length / width)), 0);

/**
 * `columns`: [{title, type: 'text'|'number'|'date', digits}]; an amount column leaves
 * `digits` out and gets them from its values. `rows`: [{cells, tone}], where a cell is a
 * value or {value, flag: true} for a doubtful one, a date is 'YYYY-MM-DD', null is an
 * empty cell, and `tone` is 'own' (the reader's issuer), 'median', 'total' or 'group'.
 */
export function workbook({ title, tab = title, subtitle = "", notes = [], columns, rows }) {
  const { look, part: stylePart } = styleBook(), strings = [];
  const string = text => { const at = strings.indexOf(text); return at >= 0 ? at : strings.push(text) - 1; };
  const cols = columns.map((column, i) => {
    const type = column.type || "text", values = rows.map(row => valueOf(row.cells[i])).filter(v => v != null);
    const digits = type === "number" ? column.digits ?? amountDigits(values) : 0;
    const longest = Math.max(0, ...values.map(v => typeof v === "number" ? Math.abs(v).toFixed(digits).length * 4 / 3 + 1 : type === "date" ? 10 : String(v).length));
    // The heading wraps between words; the filter's arrow needs room beside them.
    const word = Math.max(...column.title.split(/\s+/).map(w => w.length)) + 4;
    const width = Math.ceil(Math.min(WIDE, Math.max(NARROW, longest + 4, word)));
    return { ...column, type, digits, width, format: type === "number" ? numberFormat(digits) : type === "date" ? "dd.mm.yyyy" : null };
  });
  const total = cols.reduce((sum, c) => sum + c.width, 0), last = letter(cols.length - 1);
  const out = [], merged = [];
  const cell = (at, col, value, style) => {
    const head = `<c r="${letter(col)}${at}" s="${style}"`;
    if (value == null || value === "" || Number.isNaN(value)) return `${head}/>`;
    return typeof value === "number" ? `${head}><v>${value}</v></c>` : `${head} t="s"><v>${string(String(value))}</v></c>`;
  };
  const row = (at, height, cells) => out.push(`<row r="${at}" ht="${height}" customHeight="1">${cells.join("")}</row>`);

  // A line of text across the whole table.
  const across = (at, text, size, height) => {
    row(at, lines(text, total * TEXT_SIZE / size) * height + 4, [cell(at, 0, text, look({ size, bold: size > TEXT_SIZE, wrap: true }))]);
    if (cols.length > 1) merged.push(`A${at}:${last}${at}`);
  };
  across(1, title, TITLE_SIZE, 21);
  if (subtitle) across(2, subtitle, TEXT_SIZE, LINE_HEIGHT);
  const head = subtitle ? 4 : 3;
  row(head, Math.max(...cols.map(c => lines(c.title, c.width - 3))) * LINE_HEIGHT + 10,
    cols.map((c, i) => cell(head, i, c.title, look({ bold: true, color: "FFFFFF", fill: INK, line: true, align: c.type === "text" ? "left" : "center", wrap: true }))));
  rows.forEach(({ cells, tone }, index) => {
    const y = head + 1 + index, paint = { own: OWN, median: BAND, group: BAND }[tone] || (index % 2 ? STRIPE : "FFFFFF");
    row(y, Math.max(ROW_HEIGHT, Math.max(...cols.map((c, i) => c.type === "text" && cells[i] != null ? lines(valueOf(cells[i]), c.width - 3) : 1)) * LINE_HEIGHT + 5),
      cols.map((c, i) => {
        const value = valueOf(cells[i]), shown = c.type === "date" && value ? dayNumber(value) : value;
        return cell(y, i, shown, look({ bold: !!tone, fill: cells[i]?.flag ? FLAG : paint, line: true, wrap: c.type === "text",
          align: { text: "left", date: "center" }[c.type] || "right", format: typeof shown !== "number" ? null : c.type === "number" && vanishes(shown, c.digits) ? "0;0;0" : c.format }));
      }));
  });
  const end = head + rows.length, foot = notes.length ? end + 1 + notes.length : end;
  // The notes go under the table, as on the page: above it they would take the frozen part of the window.
  notes.forEach((text, i) => across(end + 2 + i, text, TEXT_SIZE, LINE_HEIGHT));
  const sheet = `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr><dimension ref="A1:${last}${foot}"/>`
    + `<sheetViews><sheetView showGridLines="0" workbookViewId="0"><pane xSplit="1" ySplit="${head}" topLeftCell="B${head + 1}" activePane="bottomRight" state="frozen"/><selection pane="bottomRight" activeCell="B${head + 1}" sqref="B${head + 1}"/></sheetView></sheetViews>`
    + `<sheetFormatPr defaultRowHeight="15"/><cols>${cols.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width}" customWidth="1"/>`).join("")}</cols>`
    + `<sheetData>${out.join("")}</sheetData><autoFilter ref="A${head}:${last}${end}"/>`
    + (merged.length ? `<mergeCells count="${merged.length}">${merged.map(ref => `<mergeCell ref="${ref}"/>`).join("")}</mergeCells>` : "")
    + `<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/><pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="${rows.length <= ONE_PAGE_ROWS ? 1 : 0}"/></worksheet>`;
  const tabName = sheetName(tab), inFormula = xml(`'${tabName.replaceAll("'", "''")}'`);
  const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships", pack = "http://schemas.openxmlformats.org/package/2006";
  const spreadsheet = "application/vnd.openxmlformats-officedocument.spreadsheetml";
  const relations = items => `<Relationships xmlns="${pack}/relationships">${items.map(([kind, target], i) => `<Relationship Id="rId${i + 1}" Type="${office}/${kind}" Target="${target}"/>`).join("")}</Relationships>`;
  return zip({
    "[Content_Types].xml": `<Types xmlns="${pack}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${
      [["workbook", "sheet.main"], ["worksheets/sheet1", "worksheet"], ["styles", "styles"], ["sharedStrings", "sharedStrings"]].map(([name, kind]) => `<Override PartName="/xl/${name}.xml" ContentType="${spreadsheet}.${kind}+xml"/>`).join("")}</Types>`,
    "_rels/.rels": relations([["officeDocument", "xl/workbook.xml"]]),
    "xl/workbook.xml": `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${office}"><bookViews><workbookView/></bookViews><sheets><sheet name="${xml(tabName)}" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">${inFormula}!$A$${head}:$${last}$${end}</definedName><definedName name="_xlnm.Print_Titles" localSheetId="0">${inFormula}!$${head}:$${head}</definedName></definedNames></workbook>`,
    "xl/_rels/workbook.xml.rels": relations([["worksheet", "worksheets/sheet1.xml"], ["styles", "styles.xml"], ["sharedStrings", "sharedStrings.xml"]]),
    "xl/styles.xml": stylePart(),
    "xl/sharedStrings.xml": `<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" uniqueCount="${strings.length}">${strings.map(s => `<si><t xml:space="preserve">${xml(s)}</t></si>`).join("")}</sst>`,
    "xl/worksheets/sheet1.xml": sheet,
  });
}

function crc32(bytes) {
  let crc = ~0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 1 ? crc >>> 1 ^ 0xedb88320 : crc >>> 1;
  }
  return ~crc >>> 0;
}

/** The parts as an uncompressed ZIP: each file after its own header, then the directory of them all. */
function zip(parts) {
  const encoder = new TextEncoder(), files = [], directory = [];
  let offset = 0;
  // 0x21 is 1 January 1980, the earliest date a ZIP can hold: the file carries no clock of the reader's.
  const header = (signature, fields) => { const view = new DataView(new ArrayBuffer(4 + fields.reduce((n, [size]) => n + size, 0)));
    view.setUint32(0, signature, true); let at = 4;
    for (const [size, value] of fields) { if (size === 2) view.setUint16(at, value, true); else view.setUint32(at, value, true); at += size; }
    return new Uint8Array(view.buffer); };
  for (const [path, text] of Object.entries(parts)) {
    const name = encoder.encode(path), data = encoder.encode(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${text}`);
    const common = [[2, 20], [2, 0], [2, 0], [2, 0], [2, 0x21], [4, crc32(data)], [4, data.length], [4, data.length], [2, name.length], [2, 0]];
    const local = header(0x04034b50, common);
    files.push(local, name, data);
    directory.push(header(0x02014b50, [[2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), name);
    offset += local.length + name.length + data.length;
  }
  const size = directory.reduce((n, chunk) => n + chunk.length, 0), count = Object.keys(parts).length;
  const chunks = [...files, ...directory, header(0x06054b50, [[2, 0], [2, 0], [2, count], [2, count], [4, size], [4, offset], [2, 0]])];
  const bytes = new Uint8Array(chunks.reduce((n, chunk) => n + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) { bytes.set(chunk, at); at += chunk.length; }
  return bytes;
}

export const saveWorkbook = (name, table) => saveFile(`${name}.xlsx`, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", workbook(table));
