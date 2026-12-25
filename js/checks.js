// Plausibility checks. These are not an official EN 16931 / KoSIT validation:
// they catch the mistakes that cost a bookkeeper time.
import { toMicro, fromMicro, abs, decimals } from './money.js';

const m = (v) => toMicro(v) ?? 0n;
const total = (values) => values.reduce((a, v) => a + m(v), 0n);

export function validIban(value) {
  const iban = value.replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const digits = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let rest = 0;
  for (const d of digits) rest = (rest * 10 + Number(d)) % 97;
  return rest === 1;
}

/** Returns [{ level: 'error' | 'warn', code, expected?, found? }]. */
export function checkInvoice(inv) {
  const out = [];
  const add = (level, code, expected, found) => out.push({ level, code, ...(expected === undefined ? {} : { expected, found }) });
  const t = inv.totals;
  const cent = 10n ** BigInt(6 - decimals(inv.currency));
  const compare = (code, expected, found, tolerance = 0n) => {
    if (found === '') return;
    // Lines may carry more decimals than the totals, so compare at currency precision.
    const rounded = ((abs(expected) + cent / 2n) / cent) * cent * (expected < 0n ? -1n : 1n);
    const gap = abs(rounded - m(found)) < abs(expected - m(found)) ? abs(rounded - m(found)) : abs(expected - m(found));
    // One or two cents is usually rounding, not a wrong invoice.
    if (gap > tolerance) add(gap <= cent * 2n ? 'warn' : 'error', code, fromMicro(expected), found);
  };

  if (!inv.number) add('error', 'no-number');
  if (!inv.issueDate) add('error', 'no-date');
  if (!inv.currency) add('error', 'no-currency');
  if (!inv.seller.name) add('error', 'no-seller');
  // Saudi simplified (B2C) invoices do not name the buyer.
  if (!inv.buyer.name && inv.profile !== 'ZATCA') add('warn', 'no-buyer');
  if (inv.issueDate && inv.dueDate && inv.dueDate < inv.issueDate) add('warn', 'due-before-issue');
  if (t.gross === '' && t.payable === '') add('error', 'no-total');

  // Sub-lines and information lines repeat amounts that are already counted.
  const counted = inv.lines.filter((l) => !['GROUP', 'INFORMATION'].includes(l.kind));
  if (counted.some((l) => l.net !== '')) compare('line-sum', total(counted.map((l) => l.net)), t.lines);
  if (t.lines !== '') compare('net-sum', m(t.lines) - m(t.allowances) + m(t.charges), t.net);
  if (t.net !== '') compare('gross-sum', m(t.net) + m(t.tax), t.gross);
  // The MINIMUM profile has no field for a prepayment, so a gap proves nothing there.
  if (t.gross !== '' && (inv.lines.length || t.prepaid !== '')) compare('payable-sum', m(t.gross) - m(t.prepaid) + m(t.rounding) + m(t.thirdParty), t.payable);
  if (inv.vat.length) {
    if (t.tax !== '') compare('vat-sum', total(inv.vat.map((v) => v.tax)), t.tax);
    for (const v of inv.vat) {
      // Reverse charge, exports and margin schemes state a rate but charge no tax.
      if ((v.cat && v.cat !== 'S') || v.rate === '' || v.base === '' || v.tax === '') continue;
      const expected = (m(v.base) * m(v.rate)) / 100_000_000n;
      if (abs(expected - m(v.tax)) > cent * 2n) add('warn', 'vat-rate', fromMicro(expected), v.tax);
    }
  }
  for (const iban of inv.ibans) if (/^[A-Z]{2}\d{2}/i.test(iban) && !validIban(iban)) add('warn', 'iban', '', iban);
  if (inv.seller.country === 'SA' && inv.seller.vatId && !/^3\d{13}3$/.test(inv.seller.vatId)) add('warn', 'sa-vat', '3…3 (15)', inv.seller.vatId);
  return out;
}

const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Indexes of invoices that repeat an earlier one: same seller and same number. */
export function findDuplicates(invoices) {
  const seen = new Map();
  const dupes = new Map();
  invoices.forEach((inv, i) => {
    const seller = norm(inv.seller.vatId || inv.seller.name);
    if (!seller || !inv.number) return;
    const key = `${seller}|${norm(inv.number)}`;
    if (seen.has(key)) dupes.set(i, seen.get(key));
    else seen.set(key, i);
  });
  return dupes;
}

/** Credit notes carry positive amounts in the file; in a table they must subtract. */
export function signed(inv, value) {
  const micro = toMicro(value);
  return micro === null ? null : Number(fromMicro(inv.credit ? -micro : micro));
}
