// Reads EN 16931 style e-invoices into one plain object.
// Syntaxes: UBL 2.1 (XRechnung, Peppol BIS, PINT AE, ZATCA) and
// UN/CEFACT CII (XRechnung, ZUGFeRD 1 and 2, Factur-X).
import { toMicro, fromMicro } from './money.js';

export class InvoiceError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}: ${detail}` : code);
    this.code = code;
  }
}

const ELEMENT = 1;
const local = (el) => el.localName || el.nodeName.replace(/^.*:/, '');
const kids = (el, ...names) => {
  const out = [];
  if (el) for (let n = el.firstChild; n; n = n.nextSibling)
    if (n.nodeType === ELEMENT && (!names.length || names.includes(local(n)))) out.push(n);
  return out;
};
const kid = (el, ...names) => kids(el, ...names)[0] || null;
/** Walk a path; each step may list alternatives as "A|B". */
const at = (el, path) => path.split('/').reduce((node, step) => (node ? kid(node, ...step.split('|')) : null), el);
const all = (el, path) => path.split('/').reduce((nodes, step) => nodes.flatMap((n) => kids(n, ...step.split('|'))), el ? [el] : []);
const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
const get = (el, path) => text(at(el, path));
const firstText = (...values) => values.find(Boolean) || '';

const number = (el) => {
  const micro = toMicro(text(el));
  return micro === null ? '' : fromMicro(micro);
};
const num = (el, path) => number(at(el, path));
const sum = (values) => fromMicro(values.reduce((a, v) => a + (toMicro(v) ?? 0n), 0n));

function isoDate(value) {
  const s = value.trim();
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s) || /^(\d{4})(\d{2})(\d{2})/.exec(s);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
}

const CREDIT_CODES = ['81', '83', '261', '296', '308', '381', '396', '420', '458', '532'];

function findRoot(doc) {
  const root = doc?.documentElement;
  if (!root) throw new InvoiceError('not-xml');
  const known = ['Invoice', 'CreditNote', 'CrossIndustryInvoice', 'CrossIndustryDocument'];
  if (known.includes(local(root))) return root;
  // Peppol messages arrive wrapped in a StandardBusinessDocument envelope.
  const inner = kids(root).find((el) => known.includes(local(el)));
  if (inner) return inner;
  throw new InvoiceError('unsupported', local(root));
}

function profileName(id) {
  const s = id.toLowerCase();
  if (s.includes('xrechnung')) return 'XRechnung';
  if (s.includes('pint:') || s.includes('@ae-') || s.includes('@ae')) return s.includes('ae') ? 'PINT AE' : 'PINT';
  if (s.includes('peppol')) return 'Peppol BIS';
  if (s.includes('factur-x') || s.includes('zugferd') || s.includes('ferd:')) return 'ZUGFeRD / Factur-X';
  if (s.startsWith('reporting:')) return 'ZATCA';
  return s.includes('en16931') ? 'EN 16931' : '';
}

// --- UBL ---------------------------------------------------------------------

function ublParty(wrapper) {
  const p = wrapper && (at(wrapper, 'Party') || wrapper);
  const schemes = all(p, 'PartyTaxScheme');
  const byScheme = (vat) => schemes.find((s) => (get(s, 'TaxScheme/ID').toUpperCase() === 'VAT') === vat);
  return {
    name: firstText(get(p, 'PartyLegalEntity/RegistrationName'), get(p, 'PartyName/Name')),
    vatId: get(byScheme(true), 'CompanyID').replace(/\s/g, ''),
    taxId: firstText(get(byScheme(false), 'CompanyID'), get(p, 'PartyLegalEntity/CompanyID'), get(p, 'PartyIdentification/ID')),
    street: [get(p, 'PostalAddress/StreetName'), get(p, 'PostalAddress/BuildingNumber'), get(p, 'PostalAddress/AdditionalStreetName')].filter(Boolean).join(' '),
    zip: get(p, 'PostalAddress/PostalZone'),
    city: get(p, 'PostalAddress/CityName'),
    country: get(p, 'PostalAddress/Country/IdentificationCode').toUpperCase(),
    email: get(p, 'Contact/ElectronicMail'),
  };
}

function parseUbl(root) {
  const isNote = local(root) === 'CreditNote';
  const currency = get(root, 'DocumentCurrencyCode').toUpperCase();
  const type = get(root, 'InvoiceTypeCode|CreditNoteTypeCode');
  const totals = at(root, 'LegalMonetaryTotal|RequestedMonetaryTotal');

  // A second TaxTotal may restate the tax in the accounting currency.
  const taxTotals = kids(root, 'TaxTotal');
  const inCurrency = taxTotals.filter((x) => (at(x, 'TaxAmount')?.getAttribute('currencyID') || currency).toUpperCase() === currency);
  const taxTotal = inCurrency.find((x) => at(x, 'TaxSubtotal')) || inCurrency[0] || null;

  const category = (el) => ({ cat: get(el, 'ID'), rate: num(el, 'Percent') });
  const allowance = (flag) => kids(root, 'AllowanceCharge').filter((a) => (get(a, 'ChargeIndicator') === 'true') === flag).map((a) => num(a, 'Amount'));

  const lines = kids(root, 'InvoiceLine', 'CreditNoteLine').map((l) => {
    const qty = at(l, 'InvoicedQuantity|CreditedQuantity');
    const item = at(l, 'Item');
    return {
      id: get(l, 'ID'),
      name: get(item, 'Name'),
      desc: get(item, 'Description'),
      itemNo: get(item, 'SellersItemIdentification/ID'),
      qty: number(qty),
      unit: qty?.getAttribute('unitCode') || '',
      price: num(l, 'Price/PriceAmount'),
      net: num(l, 'LineExtensionAmount'),
      ...category(at(item, 'ClassifiedTaxCategory')),
    };
  });

  return {
    syntax: 'UBL',
    profile: firstText(profileName(get(root, 'CustomizationID')), profileName(get(root, 'ProfileID'))) || 'UBL',
    credit: isNote || CREDIT_CODES.includes(type),
    type,
    number: get(root, 'ID'),
    issueDate: isoDate(get(root, 'IssueDate')),
    dueDate: isoDate(firstText(get(root, 'DueDate'), get(root, 'PaymentMeans/PaymentDueDate'))),
    deliveryDate: isoDate(firstText(get(root, 'Delivery/ActualDeliveryDate'), get(root, 'InvoicePeriod/EndDate'))),
    currency,
    buyerRef: get(root, 'BuyerReference'),
    orderRef: get(root, 'OrderReference/ID'),
    precedingRef: get(root, 'BillingReference/InvoiceDocumentReference/ID'),
    seller: ublParty(at(root, 'AccountingSupplierParty')),
    buyer: ublParty(at(root, 'AccountingCustomerParty')),
    ibans: all(root, 'PaymentMeans/PayeeFinancialAccount/ID').map(text).filter(Boolean),
    payRef: get(root, 'PaymentMeans/PaymentID'),
    terms: kids(root, 'PaymentTerms').map((x) => get(x, 'Note')).filter(Boolean).join(' '),
    notes: kids(root, 'Note').map(text).filter(Boolean),
    lines,
    vat: all(taxTotal, 'TaxSubtotal').map((s) => ({
      ...category(at(s, 'TaxCategory')),
      base: num(s, 'TaxableAmount'),
      tax: num(s, 'TaxAmount'),
      reason: get(s, 'TaxCategory/TaxExemptionReason'),
    })),
    totals: {
      lines: num(totals, 'LineExtensionAmount'),
      allowances: num(totals, 'AllowanceTotalAmount') || sum(allowance(false)),
      charges: num(totals, 'ChargeTotalAmount') || sum(allowance(true)),
      net: num(totals, 'TaxExclusiveAmount'),
      tax: num(taxTotal, 'TaxAmount'),
      gross: num(totals, 'TaxInclusiveAmount'),
      prepaid: num(totals, 'PrepaidAmount'),
      rounding: num(totals, 'PayableRoundingAmount'),
      // Amounts collected for third parties: XRechnung extension, and EN 16931:2026 collection lines.
      thirdParty: sum([
        ...(/extension/i.test(get(root, 'CustomizationID')) ? all(root, 'PrepaidPayment/PaidAmount') : []),
        ...all(root, 'CollectionInvoiceLine|CollectionCreditNoteLine/TaxInclusiveLineExtensionAmount'),
      ].map(number)),
      payable: num(totals, 'PayableAmount'),
    },
  };
}

// --- CII ---------------------------------------------------------------------

const ciiDate = (el, path) => isoDate(get(el, `${path}/DateTimeString|DateString`));

function ciiParty(p) {
  const regs = all(p, 'SpecifiedTaxRegistration/ID');
  const reg = (scheme) => text(regs.find((r) => r.getAttribute('schemeID') === scheme));
  return {
    name: firstText(get(p, 'Name'), get(p, 'SpecifiedLegalOrganization/TradingBusinessName')),
    vatId: reg('VA').replace(/\s/g, ''),
    taxId: firstText(reg('FC'), get(p, 'SpecifiedLegalOrganization/ID'), get(p, 'GlobalID'), get(p, 'ID')),
    street: [get(p, 'PostalTradeAddress/LineOne'), get(p, 'PostalTradeAddress/LineTwo')].filter(Boolean).join(' '),
    zip: get(p, 'PostalTradeAddress/PostcodeCode'),
    city: get(p, 'PostalTradeAddress/CityName'),
    country: get(p, 'PostalTradeAddress/CountryID').toUpperCase(),
    email: get(p, 'DefinedTradeContact/EmailURIUniversalCommunication/URIID'),
  };
}

function parseCii(root) {
  const doc = at(root, 'ExchangedDocument|HeaderExchangedDocument');
  const trade = at(root, 'SupplyChainTradeTransaction|SpecifiedSupplyChainTradeTransaction');
  const agreement = at(trade, 'ApplicableHeaderTradeAgreement|ApplicableSupplyChainTradeAgreement');
  const delivery = at(trade, 'ApplicableHeaderTradeDelivery|ApplicableSupplyChainTradeDelivery');
  const settle = at(trade, 'ApplicableHeaderTradeSettlement|ApplicableSupplyChainTradeSettlement');
  const totals = at(settle, 'SpecifiedTradeSettlementHeaderMonetarySummation|SpecifiedTradeSettlementMonetarySummation');
  const currency = get(settle, 'InvoiceCurrencyCode').toUpperCase();
  const type = get(doc, 'TypeCode');
  const context = get(root, 'ExchangedDocumentContext|SpecifiedExchangedDocumentContext/GuidelineSpecifiedDocumentContextParameter/ID');

  const category = (el) => ({ cat: get(el, 'CategoryCode'), rate: num(el, 'RateApplicablePercent|ApplicablePercent') });
  const taxTotals = kids(totals, 'TaxTotalAmount');
  const tax = taxTotals.find((x) => (x.getAttribute('currencyID') || currency).toUpperCase() === currency);

  const lines = kids(trade, 'IncludedSupplyChainTradeLineItem').map((l) => {
    const product = at(l, 'SpecifiedTradeProduct');
    const lineSettle = at(l, 'SpecifiedLineTradeSettlement|SpecifiedSupplyChainTradeSettlement');
    const lineAgreement = at(l, 'SpecifiedLineTradeAgreement|SpecifiedSupplyChainTradeAgreement');
    const qty = at(l, 'SpecifiedLineTradeDelivery|SpecifiedSupplyChainTradeDelivery/BilledQuantity');
    return {
      id: get(l, 'AssociatedDocumentLineDocument/LineID'),
      kind: get(l, 'AssociatedDocumentLineDocument/LineStatusReasonCode'),
      name: firstText(get(product, 'Name'), get(l, 'AssociatedDocumentLineDocument/IncludedNote/Content')),
      desc: get(product, 'Description'),
      itemNo: get(product, 'SellerAssignedID'),
      qty: number(qty),
      unit: qty?.getAttribute('unitCode') || '',
      price: num(lineAgreement, 'NetPriceProductTradePrice/ChargeAmount'),
      net: num(lineSettle, 'SpecifiedTradeSettlementLineMonetarySummation|SpecifiedTradeSettlementMonetarySummation/LineTotalAmount'),
      ...category(at(lineSettle, 'ApplicableTradeTax')),
    };
  });

  return {
    syntax: 'CII',
    profile: profileName(context) || 'CII',
    credit: CREDIT_CODES.includes(type),
    type,
    number: get(doc, 'ID'),
    issueDate: ciiDate(doc, 'IssueDateTime'),
    dueDate: ciiDate(settle, 'SpecifiedTradePaymentTerms/DueDateDateTime'),
    deliveryDate: ciiDate(delivery, 'ActualDeliverySupplyChainEvent/OccurrenceDateTime'),
    currency,
    buyerRef: get(agreement, 'BuyerReference'),
    orderRef: get(agreement, 'BuyerOrderReferencedDocument/IssuerAssignedID|ID'),
    precedingRef: get(settle, 'InvoiceReferencedDocument/IssuerAssignedID|ID'),
    seller: ciiParty(at(agreement, 'SellerTradeParty')),
    buyer: ciiParty(at(agreement, 'BuyerTradeParty')),
    ibans: all(settle, 'SpecifiedTradeSettlementPaymentMeans/PayeePartyCreditorFinancialAccount/IBANID').map(text).filter(Boolean),
    payRef: get(settle, 'PaymentReference'),
    terms: kids(settle, 'SpecifiedTradePaymentTerms').map((x) => get(x, 'Description')).filter(Boolean).join(' '),
    notes: kids(doc, 'IncludedNote').map((x) => get(x, 'Content')).filter(Boolean),
    lines,
    vat: kids(settle, 'ApplicableTradeTax').map((x) => ({
      ...category(x),
      base: num(x, 'BasisAmount'),
      tax: num(x, 'CalculatedAmount'),
      reason: get(x, 'ExemptionReason'),
    })),
    totals: {
      lines: num(totals, 'LineTotalAmount'),
      allowances: num(totals, 'AllowanceTotalAmount') || '0',
      charges: num(totals, 'ChargeTotalAmount') || '0',
      net: num(totals, 'TaxBasisTotalAmount'),
      tax: number(tax),
      gross: num(totals, 'GrandTotalAmount'),
      prepaid: num(totals, 'TotalPrepaidAmount'),
      rounding: num(totals, 'RoundingAmount'),
      thirdParty: '0',
      payable: num(totals, 'DuePayableAmount'),
    },
  };
}

export function parseInvoice(doc) {
  const root = findRoot(doc);
  return ['Invoice', 'CreditNote'].includes(local(root)) ? parseUbl(root) : parseCii(root);
}

/** Decode XML bytes using the byte order mark or the declared encoding. */
export function decodeXml(bytes) {
  let encoding = 'utf-8';
  if (bytes[0] === 0xff && bytes[1] === 0xfe) encoding = 'utf-16le';
  else if (bytes[0] === 0xfe && bytes[1] === 0xff) encoding = 'utf-16be';
  else {
    const head = new TextDecoder('latin1').decode(bytes.subarray(0, 200));
    const declared = /<\?xml[^>]*encoding=["']([\w.:-]+)["']/i.exec(head)?.[1];
    if (declared && !/^utf-?16/i.test(declared)) encoding = declared;
  }
  let decoder;
  try { decoder = new TextDecoder(encoding); } catch { decoder = new TextDecoder(); }
  const xml = decoder.decode(bytes);
  // Invoices never need a DTD, and refusing one rules out entity tricks.
  if (/<!DOCTYPE/i.test(xml)) throw new InvoiceError('doctype');
  return xml;
}
