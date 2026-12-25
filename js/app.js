import { parseInvoice, decodeXml, InvoiceError } from './parse.js';
import { invoiceXmlFromPdf } from './pdf.js';
import { checkInvoice, findDuplicates } from './checks.js';
import { buildSheets } from './workbook.js';
import { writeXlsx } from './xlsx.js';
import { display, toMicro } from './money.js';
import { STRINGS, fill } from './strings.js';
import { CONFIG } from './config.js';
import { isLicensed, activate, recheck } from './license.js';
import { unzipSync } from '../vendor/fflate.js';

const lang = document.documentElement.lang in STRINGS ? document.documentElement.lang : 'en';
const s = STRINGS[lang];
const base = document.body.dataset.base;
const MAX_FILE = 50 * 1024 * 1024;
const state = { entries: [], skipped: [], query: '', demo: false, busy: false };
const $ = (id) => document.getElementById(id);

// File contents are untrusted: they reach the page only through textContent.
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === false || v == null) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false && c !== ''));
  return el;
}

// --- Reading -----------------------------------------------------------------
let pdfjsPromise;
const loadPdfjs = () => (pdfjsPromise ??= import('../vendor/pdf.min.mjs').then((m) => {
  m.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href;
  return m;
}));

function readXml(bytes) {
  const doc = new DOMParser().parseFromString(decodeXml(bytes), 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) throw new InvoiceError('not-xml');
  return parseInvoice(doc);
}

async function readOne(name, bytes) {
  const isPdf = bytes[0] === 0x25 && bytes[1] === 0x50; // "%P"
  const xml = isPdf ? await invoiceXmlFromPdf(await loadPdfjs(), bytes) : bytes;
  const inv = readXml(xml);
  return { file: name, inv, base: checkInvoice(inv), checks: [] };
}

/** Expand ZIP archives, refusing entries that would unpack to more than 50 MB. */
function expand(name, bytes) {
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) return [{ name, bytes }];
  const tooBig = [];
  let files;
  try {
    files = unzipSync(bytes, { filter: (f) => {
      if (!/\.(xml|pdf)$/i.test(f.name) || /(^|\/)(__MACOSX|\._)/.test(f.name)) return false;
      if (f.originalSize > MAX_FILE) { tooBig.push(f.name); return false; }
      return true;
    } });
  } catch { throw new InvoiceError('zip'); }
  for (const f of tooBig) state.skipped.push({ file: f, code: 'big' });
  return Object.entries(files).map(([n, b]) => ({ name: n, bytes: b }));
}

const nextFrame = () => new Promise((r) => setTimeout(r));

async function addFiles(fileList, { demo = false } = {}) {
  if (state.busy) return;
  const files = [...fileList];
  if (!files.length) return;
  if (demo || state.demo) reset();
  state.busy = true; state.demo = demo;
  document.body.classList.add('has-results');
  const progress = $('progress');
  let done = 0;
  let last = performance.now();
  for (const file of files) {
    try {
      if (!/\.(xml|pdf|zip)$/i.test(file.name)) throw new InvoiceError('type');
      if (file.size > MAX_FILE) throw new InvoiceError('big');
      for (const part of expand(file.name, new Uint8Array(await file.arrayBuffer()))) {
        try { state.entries.push(await readOne(part.name, part.bytes)); } catch (err) { skip(part.name, err); }
      }
    } catch (err) { skip(file.name, err); }
    done += 1;
    if (performance.now() - last > 60) {
      progress.textContent = fill(s.reading, { done, total: files.length });
      await nextFrame(); last = performance.now();
    }
  }
  progress.textContent = '';
  state.busy = false;
  flagDuplicates();
  render();
  $('results').scrollIntoView({ block: 'start' });
}

function skip(file, err) {
  if (!(err instanceof InvoiceError)) console.error(file, err);
  state.skipped.push({ file, code: err instanceof InvoiceError ? err.code : 'unknown' });
}

function flagDuplicates() {
  const dupes = findDuplicates(state.entries.map((e) => e.inv));
  state.entries.forEach((e, i) => {
    e.duplicateOf = dupes.get(i);
    e.checks = e.duplicateOf === undefined ? e.base : [...e.base, { level: 'warn', code: 'duplicate', found: state.entries[e.duplicateOf].file }];
  });
}

function reset() { Object.assign(state, { entries: [], skipped: [], query: '', demo: false }); }

// --- Table ---------------------------------------------------------------------
const levelOf = (e) => (e.checks.some((c) => c.level === 'error') ? 'error' : e.checks.length ? 'warn' : 'ok');
const amount = (inv, v) => {
  const micro = toMicro(v);
  return micro === null ? '' : display(inv.credit && micro !== 0n ? (v.startsWith('-') ? v.slice(1) : `-${v}`) : v, inv.currency);
};
const SHOW = 500;

function render() {
  const has = state.entries.length || state.skipped.length;
  document.body.classList.toggle('has-results', Boolean(has));
  if (!has) { $('results').replaceChildren(); return; }
  const flagged = state.entries.filter((e) => e.checks.length).length;
  const tbody = h('tbody');
  const paint = () => {
    const q = state.query.trim().toLowerCase();
    const hits = state.entries.filter((e) => !q || [e.inv.number, e.inv.seller.name, e.inv.buyer.name, e.file].some((v) => v.toLowerCase().includes(q)));
    tbody.replaceChildren(...hits.slice(0, SHOW).map(row));
    more.hidden = hits.length <= SHOW;
    more.textContent = `${SHOW} / ${hits.length}`;
  };
  const more = h('p', { class: 'more' });
  const head = [s.col.status, s.col.number, s.col.issued, s.col.seller, s.col.net, s.col.tax, s.col.payable, s.col.currency, s.col.format];
  $('results').replaceChildren(
    h('div', { class: 'bar' },
      h('p', { class: 'counts' }, state.demo ? h('span', { class: 'tag' }, s.demo) : null,
        h('strong', {}, fill(s.read, { n: state.entries.length })),
        flagged ? h('span', { class: 'is-warn' }, fill(s.flagged, { n: flagged })) : null,
        state.skipped.length ? h('a', { href: '#skipped' }, fill(s.skipped, { n: state.skipped.length })) : null),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'quiet', onclick: () => { reset(); render(); $('drop').focus(); } }, s.clear),
        h('button', { type: 'button', class: 'quiet', onclick: () => $('file').click() }, s.addMore),
        state.entries.length ? h('button', { type: 'button', class: 'primary', onclick: exportClicked }, s.export) : null)),
    state.entries.length > 8 ? h('input', { type: 'search', class: 'find', placeholder: s.search, 'aria-label': s.search, oninput: (e) => { state.query = e.target.value; paint(); } }) : null || '',
    state.entries.length ? h('div', { class: 'table', tabindex: 0, role: 'region', 'aria-label': s.sheet.invoices },
      h('table', {}, h('thead', {}, h('tr', {}, head.map((t, i) => h('th', { scope: 'col', class: i >= 4 && i <= 6 ? 'num' : '' }, t)))), tbody)) : '',
    more,
    state.skipped.length ? h('section', { id: 'skipped', class: 'skipped' }, h('h2', {}, s.skippedTitle), h('ul', {}, state.skipped.map((k) => h('li', {}, h('bdi', {}, k.file), h('span', {}, s.error[k.code] || s.error.unknown))))) : '',
  );
  paint();
}

function row(e) {
  const { inv } = e;
  const level = levelOf(e);
  const open = () => showInvoice(e);
  return h('tr', { onclick: open },
    h('td', {}, h('span', { class: `pill ${level}` }, s.status[level])),
    h('td', {}, h('button', { type: 'button', class: 'link', 'aria-label': fill(s.view, { n: inv.number || e.file }), onclick: (ev) => { ev.stopPropagation(); open(); } }, h('bdi', {}, inv.number || '–')), inv.credit ? h('small', {}, s.type.credit) : null),
    h('td', { class: 'nowrap' }, inv.issueDate),
    h('td', { class: 'seller' }, h('bdi', {}, inv.seller.name)),
    ...['net', 'tax', 'payable'].map((k) => h('td', { class: 'num' }, amount(inv, inv.totals[k]))),
    h('td', {}, inv.currency),
    h('td', { class: 'nowrap' }, inv.profile));
}

// --- One invoice, readable and printable ------------------------------------------
const dialog = h('dialog', { class: 'sheet', 'aria-labelledby': 'inv-title' });
const keyDialog = h('dialog', { class: 'sheet small', 'aria-labelledby': 'key-title' });
document.body.append(dialog, keyDialog);
for (const d of [dialog, keyDialog]) d.addEventListener('click', (e) => { if (e.target === d) d.close(); });

const facts = (pairs) => h('dl', {}, pairs.filter(([, v]) => v).map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, h('bdi', {}, v)))));
const party = (title, p) => h('section', {}, h('h3', {}, title), h('p', {}, h('strong', {}, h('bdi', {}, p.name)), h('br'), [p.street, [p.zip, p.city].filter(Boolean).join(' '), p.country].filter(Boolean).join(', ')), p.vatId || p.taxId ? h('p', {}, h('bdi', {}, p.vatId || p.taxId)) : null);

function showInvoice(e) {
  const { inv } = e; const t = inv.totals;
  const d = (v) => display(v, inv.currency);
  dialog.replaceChildren(
    h('div', { class: 'sheet-head' }, h('h2', { id: 'inv-title' }, inv.credit ? s.type.credit : s.type.invoice, ' ', h('bdi', {}, inv.number)),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'quiet', onclick: () => window.print() }, s.print), h('button', { type: 'button', class: 'quiet', onclick: () => dialog.close() }, s.close))),
    e.checks.length ? h('ul', { class: 'findings' }, e.checks.map((c) => h('li', { class: c.level }, s.check[c.code] || c.code, c.expected && c.found ? ` ${s.col.expected}: ${c.expected}. ${s.col.found}: ${c.found}.` : c.found ? ` ${c.found}` : ''))) : '',
    h('div', { class: 'parties' }, party(s.col.seller, inv.seller), party(s.col.buyer, inv.buyer)),
    facts([[s.col.issued, inv.issueDate], [s.col.due, inv.dueDate], [s.col.delivered, inv.deliveryDate], [s.col.order, inv.orderRef], [s.col.buyerRef, inv.buyerRef], [s.col.format, inv.profile]]),
    inv.lines.length ? h('div', { class: 'table' }, h('table', {}, h('thead', {}, h('tr', {}, [s.col.line, s.col.item, s.col.qty, s.col.price, s.col.rate, s.col.net].map((x, i) => h('th', { scope: 'col', class: i > 1 ? 'num' : '' }, x)))),
      h('tbody', {}, inv.lines.map((l) => h('tr', {}, h('td', {}, l.id), h('td', { class: 'item' }, h('bdi', {}, l.name), l.desc && l.desc !== l.name ? h('small', {}, h('bdi', {}, l.desc)) : null), h('td', { class: 'num' }, l.qty), h('td', { class: 'num' }, l.price), h('td', { class: 'num' }, l.rate), h('td', { class: 'num' }, d(l.net))))))) : '',
    h('dl', { class: 'totals' }, [[s.col.net, t.net], [s.col.tax, t.tax], [s.col.gross, t.gross], [s.col.prepaid, toMicro(t.prepaid) ? t.prepaid : ''], [s.col.payable, t.payable]].filter(([, v]) => v !== '').map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, `${d(v)} ${inv.currency}`)))),
    facts([[s.col.iban, inv.ibans.join(', ')], [s.col.payRef, inv.payRef], [s.col.terms, inv.terms], [s.col.note, inv.notes.join(' ')], [s.col.file, e.file]]));
  dialog.showModal();
  dialog.scrollTop = 0;
}

// --- Export and licence --------------------------------------------------------------
function save(entries) {
  const bytes = writeXlsx(buildSheets(entries, s), { rtl: lang === 'ar' });
  const url = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const now = new Date();
  const stamp = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map((n) => String(n).padStart(2, '0')).join('-');
  h('a', { href: url, download: `${s.fileName}-${stamp}.xlsx` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

function exportClicked() {
  if (state.demo || isLicensed() || state.entries.length <= CONFIG.freeExport) save(state.entries);
  else openKeyDialog(true);
}

const buyHref = () => CONFIG.checkoutUrl || `mailto:${CONFIG.email}?subject=${encodeURIComponent('StapelSheet licence')}`;

function openKeyDialog(limited) {
  const v = { n: state.entries.length, free: CONFIG.freeExport, price: CONFIG.price };
  const message = h('p', { class: 'message', role: 'status' });
  const input = h('input', { id: 'key', autocomplete: 'off', spellcheck: 'false', required: true });
  const button = h('button', { class: 'quiet' }, s.activate);
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault();
    button.disabled = true; message.textContent = s.activating;
    const result = await activate(input.value);
    button.disabled = false;
    message.textContent = { ok: s.activated, invalid: s.keyInvalid, limit: s.keyLimit, offline: s.keyOffline }[result];
    if (result === 'ok') { paintLicence(); if (limited) { keyDialog.close(); save(state.entries); } }
  } }, h('label', { for: 'key' }, s.key), h('div', { class: 'row' }, input, button), message);
  keyDialog.replaceChildren(
    h('div', { class: 'sheet-head' }, h('h2', { id: 'key-title' }, limited ? fill(s.limitTitle, v) : s.haveKey), h('button', { type: 'button', class: 'quiet', onclick: () => keyDialog.close() }, s.close)),
    h('p', {}, fill(s.limitText, v)),
    h('div', { class: 'choices' }, h('a', { class: 'button primary', href: buyHref() }, fill(CONFIG.checkoutUrl ? s.buy : s.buyMail, v)),
      limited ? h('button', { type: 'button', class: 'quiet', onclick: () => { keyDialog.close(); save(state.entries.slice(0, CONFIG.freeExport)); } }, fill(s.exportFree, v)) : null),
    form);
  keyDialog.showModal();
}

function paintLicence() {
  for (const el of document.querySelectorAll('[data-key]')) el.textContent = isLicensed() ? s.licensed : s.haveKey;
}

// --- Wiring ----------------------------------------------------------------------------
const drop = $('drop');
const input = $('file');
drop.addEventListener('click', () => input.click());
input.addEventListener('change', () => { addFiles(input.files).finally(() => { input.value = ''; }); });
for (const type of ['dragenter', 'dragover']) addEventListener(type, (e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); document.body.classList.add('dragging'); } });
addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dragging'); });
addEventListener('drop', (e) => { e.preventDefault(); document.body.classList.remove('dragging'); addFiles(e.dataTransfer.files); });

$('sample').addEventListener('click', async (e) => {
  e.currentTarget.disabled = true;
  try {
    const res = await fetch(`${base}samples/samples.zip`);
    if (!res.ok) throw new Error(`samples: ${res.status}`);
    await addFiles([new File([await res.blob()], 'samples.zip')], { demo: true });
  } finally { $('sample').disabled = false; }
});
for (const el of document.querySelectorAll('[data-key]')) el.addEventListener('click', () => openKeyDialog(false));
for (const el of document.querySelectorAll('[data-buy]')) { el.href = buyHref(); el.textContent = fill(CONFIG.checkoutUrl ? s.buy : s.buyMail, { price: CONFIG.price }); }
paintLicence();
recheck().then(paintLicence);
document.documentElement.dataset.ready = 'true';
