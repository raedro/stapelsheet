// Turns read invoices into the sheets of the workbook.
import { signed } from './checks.js';
import { toMicro, fromMicro } from './money.js';

const plain = (v) => (toMicro(v) === null ? null : Number(v));

/** entries: [{ file, inv, checks, duplicateOf }], s: UI strings. */
export function buildSheets(entries, s) {
  const c = s.col;
  const text = (title, width) => ({ title, type: 'text', width });
  const money = (title) => ({ title, type: 'money', width: 13 });
  const date = (title) => ({ title, type: 'date', width: 12 });
  const status = (e) => (e.checks.some((x) => x.level === 'error') ? { value: s.status.error, type: 'bad' }
    : e.checks.length ? { value: s.status.warn, type: 'bad' } : s.status.ok);

  const invoices = {
    name: s.sheet.invoices,
    columns: [text(c.status, 12), text(c.number, 18), text(c.type, 13), date(c.issued), date(c.due), text(c.seller, 32), text(c.sellerVat, 18), text(c.country, 9), text(c.buyer, 28), text(c.buyerVat, 18), text(c.currency, 9),
      money(c.net), money(c.tax), money(c.gross), money(c.payable), text(c.iban, 27), text(c.payRef, 20), text(c.order, 16), text(c.buyerRef, 18), text(c.format, 20), text(c.file, 34)],
    rows: entries.map((e) => {
      const { inv } = e; const t = inv.totals;
      return [status(e), inv.number, inv.credit ? s.type.credit : s.type.invoice, inv.issueDate, inv.dueDate, inv.seller.name, inv.seller.vatId || inv.seller.taxId, inv.seller.country, inv.buyer.name, inv.buyer.vatId || inv.buyer.taxId, inv.currency,
        signed(inv, t.net), signed(inv, t.tax), signed(inv, t.gross), signed(inv, t.payable), inv.ibans.join(', '), inv.payRef, inv.orderRef, inv.buyerRef, inv.profile, e.file];
    }),
  };

  const lines = {
    name: s.sheet.lines,
    columns: [text(c.number, 18), text(c.seller, 28), date(c.issued), text(c.line, 8), text(c.itemNo, 15), text(c.item, 40), text(c.desc, 40), { title: c.qty, type: 'number', width: 10 }, text(c.unit, 8), money(c.price), money(c.net), { title: c.rate, type: 'number', width: 9 }, text(c.currency, 9), text(c.file, 34)],
    rows: entries.flatMap(({ inv, file }) => inv.lines.map((l) => [inv.number, inv.seller.name, inv.issueDate, l.id, l.itemNo, l.name, l.desc, plain(l.qty), l.unit, plain(l.price), signed(inv, l.net), plain(l.rate), inv.currency, file])),
  };

  const vat = {
    name: s.sheet.vat,
    columns: [text(c.number, 18), text(c.seller, 28), date(c.issued), text(c.category, 10), { title: c.rate, type: 'number', width: 9 }, money(c.base), money(c.tax), text(c.currency, 9), text(c.reason, 40), text(c.file, 34)],
    rows: entries.flatMap(({ inv, file }) => inv.vat.map((v) => [inv.number, inv.seller.name, inv.issueDate, v.cat, plain(v.rate), signed(inv, v.base), signed(inv, v.tax), inv.currency, v.reason, file])),
  };

  // Totals per currency; adding different currencies together would be meaningless.
  const groups = new Map();
  for (const e of entries) {
    if (e.duplicateOf !== undefined) continue;
    const { inv } = e;
    const g = groups.get(inv.currency) || { count: 0, net: 0n, tax: 0n, gross: 0n, payable: 0n };
    const sign = inv.credit ? -1n : 1n;
    g.count += 1;
    for (const k of ['net', 'tax', 'gross', 'payable']) g[k] += sign * (toMicro(inv.totals[k]) ?? 0n);
    groups.set(inv.currency, g);
  }
  const summary = {
    name: s.sheet.summary,
    columns: [text(c.currency, 10), { title: c.count, type: 'number', width: 11 }, money(c.net), money(c.tax), money(c.gross), money(c.payable), text(c.note, 46)],
    rows: [...groups].map(([cur, g]) => [cur, g.count, ...['net', 'tax', 'gross', 'payable'].map((k) => Number(fromMicro(g[k]))), s.summaryNote]),
  };

  const checks = {
    name: s.sheet.checks,
    columns: [text(c.severity, 12), text(c.number, 18), text(c.seller, 28), text(c.finding, 60), text(c.expected, 16), text(c.found, 28), text(c.file, 34)],
    rows: entries.flatMap(({ inv, file, checks: list }) => list.map((x) => [s.status[x.level], inv.number, inv.seller.name, s.check[x.code] || x.code, x.expected || '', x.found || '', file])),
  };
  return [invoices, lines, vat, summary, checks];
}
