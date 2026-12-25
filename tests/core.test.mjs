import test from 'node:test';
import assert from 'node:assert/strict';
import { toMicro, fromMicro, display } from '../js/money.js';
import { decodeXml } from '../js/parse.js';
import { checkInvoice, validIban, findDuplicates, signed } from '../js/checks.js';
import { buildSheets } from '../js/workbook.js';
import { writeXlsx, columnName, excelDate } from '../js/xlsx.js';
import { STRINGS } from '../js/strings.js';
import { PAGES } from '../tools/content.mjs';
import { unzipSync, strFromU8 } from '../vendor/fflate.js';
import { parse, sampleEntries } from './helpers.mjs';

const entries = await sampleEntries();
const by = (file) => entries.find((e) => e.file === file);
const codes = (file) => by(file).checks.map((c) => c.code);

test('decimal arithmetic is exact', () => {
  assert.equal(fromMicro(toMicro('0.1') + toMicro('0.2')), '0.3');
  assert.equal(toMicro('1,5'), null);
  assert.equal(toMicro('1e3'), null);
  assert.equal(fromMicro(toMicro('-.5')), '-0.5');
  assert.equal(display('1234567.005', 'EUR'), '1,234,567.01');
  assert.equal(display('-0.001', 'EUR'), '0.00');
  assert.equal(display('12.3456', 'KWD'), '12.346');
});

test('UBL and CII samples read into the same shape', () => {
  const a = by('RE-2026-1187.xml').inv; const b = by('druck_4410.xml').inv;
  assert.deepEqual(Object.keys(a).sort(), Object.keys(b).sort());
  assert.deepEqual([a.syntax, a.profile, a.number, a.issueDate, a.dueDate, a.currency], ['UBL', 'XRechnung', 'RE-2026-1187', '2026-12-03', '2026-12-17', 'EUR']);
  assert.deepEqual([b.syntax, b.profile, b.number, b.issueDate, b.dueDate, b.seller.name], ['CII', 'XRechnung', '4410', '2026-12-08', '2027-01-07', 'Druckerei Mustermann']);
  assert.equal(b.totals.net, '398.9');
  assert.equal(b.lines.length, 2);
  assert.equal(by('SA-00073.xml').inv.profile, 'ZATCA');
  assert.equal(by('INV-AE-5521.xml').inv.profile, 'PINT AE');
  assert.equal(by('SA-00073.xml').inv.seller.name, 'مؤسسة المثال للتجارة');
});

test('only the planted mistakes are reported', () => {
  assert.deepEqual(codes('RE-2026-1187.xml'), []);
  assert.deepEqual(codes('RE-2026-1187 (Kopie).xml'), ['duplicate']);
  assert.deepEqual(codes('druck_4431.xml'), ['gross-sum']);
  assert.deepEqual(codes('papier_1203.xml'), ['iban']);
  for (const f of ['druck_4410.xml', 'facture-F2026-311.xml', 'INV-AE-5521.xml', 'SA-00073.xml', 'Gutschrift-0092.xml']) assert.deepEqual(codes(f), [], f);
});

test('credit notes subtract', () => {
  const { inv } = by('Gutschrift-0092.xml');
  assert.equal(inv.credit, true);
  assert.equal(signed(inv, inv.totals.net), -10.75);
  assert.equal(signed(by('druck_4410.xml').inv, '5'), 5);
  assert.equal(signed(inv, ''), null);
});

test('IBAN check digits', () => {
  assert.ok(validIban('DE89 3704 0044 0532 0130 00'));
  assert.ok(validIban('GB82WEST12345698765432'));
  assert.ok(!validIban('DE89370400440532013001'));
});

test('duplicates need the same seller and the same number', () => {
  const inv = (vatId, number) => ({ seller: { vatId, name: '' }, number });
  assert.deepEqual([...findDuplicates([inv('DE1', 'A-1'), inv('DE2', 'A-1'), inv('de1', 'a1'), inv('', 'A-1'), inv('', 'A-1')])], [[2, 0]]);
});

test('wrapped, encoded and hostile files', () => {
  const inner = '<Invoice xmlns:c="x"><c:ID>7</c:ID></Invoice>';
  assert.equal(parse(`<StandardBusinessDocument><Header/>${inner}</StandardBusinessDocument>`).number, '7');
  assert.throws(() => parse('<html/>'), { code: 'unsupported' });
  const latin = Uint8Array.from(Buffer.from('<?xml version="1.0" encoding="ISO-8859-1"?><Invoice><ID>B\u00fcro</ID></Invoice>', 'latin1'));
  assert.equal(parse(latin).number, 'Büro');
  const utf16 = Uint8Array.from([0xff, 0xfe, ...Buffer.from('<Invoice><ID>9</ID></Invoice>', 'utf16le')]);
  assert.equal(parse(utf16).number, '9');
  assert.throws(() => decodeXml(new TextEncoder().encode('<!DOCTYPE a [<!ENTITY b "c">]><Invoice/>')), { code: 'doctype' });
  const empty = checkInvoice(parse('<Invoice/>')).map((c) => c.code);
  for (const c of ['no-number', 'no-date', 'no-currency', 'no-seller', 'no-total']) assert.ok(empty.includes(c), c);
});

test('totals leave out duplicates and keep currencies apart', () => {
  const summary = buildSheets(entries, STRINGS.en)[3];
  assert.deepEqual(summary.rows.map((r) => r.slice(0, 4)), [
    ['EUR', 6, 2113.7, 414.41], ['AED', 1, 1450, 72.5], ['SAR', 1, 2370, 355.5]]);
});

test('the workbook is well formed and text never becomes a formula', async () => {
  const { DOMParser } = await import('@xmldom/xmldom');
  const evil = structuredClone(entries[0]);
  evil.inv.seller.name = '=HYPERLINK("http://x","y")\u0000\uD800<b>';
  for (const lang of ['en', 'de', 'ar']) {
    const files = unzipSync(writeXlsx(buildSheets([...entries, evil], STRINGS[lang]), { rtl: lang === 'ar' }));
    for (const [name, bytes] of Object.entries(files)) {
      const doc = new DOMParser({ onError: (level, msg) => { throw new Error(`${name}: ${msg}`); } }).parseFromString(strFromU8(bytes), 'text/xml');
      assert.equal(doc.getElementsByTagName('f').length, 0);
    }
    assert.equal(strFromU8(files['xl/worksheets/sheet1.xml']).includes('rightToLeft'), lang === 'ar');
  }
  assert.equal(columnName(0), 'A'); assert.equal(columnName(26), 'AA');
  assert.equal(excelDate('2026-12-26'), 46382);
});

test('all languages have the same texts', () => {
  const keys = (o, p = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v, `${p}${k}.`) : [p + k]));
  for (const l of ['de', 'ar']) {
    assert.deepEqual(keys(STRINGS[l]), keys(STRINGS.en));
    assert.deepEqual(keys(PAGES[l]), keys(PAGES.en));
  }
});
