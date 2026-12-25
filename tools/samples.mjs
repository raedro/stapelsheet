// Builds samples/samples.zip from invented companies: node tools/samples.mjs
import { writeFile } from 'node:fs/promises';
import { zipSync, strToU8 } from '../vendor/fflate.js';
import { toMicro } from '../js/money.js';

const x = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const two = (micro) => { const v = (micro + 5000n) / 10000n; return `${v / 100n}.${String(v % 100n).padStart(2, '0')}`; };
const IBAN = 'DE89370400440532013000'; // the published example IBAN

function sums(inv) {
  const lines = inv.lines.map(([name, qty, price]) => ({ name, qty, price, net: two((toMicro(qty) * toMicro(price)) / 1_000_000n) }));
  const net = lines.reduce((a, l) => a + toMicro(l.net), 0n);
  const tax = toMicro(two((net * toMicro(inv.rate)) / 100_000_000n));
  return { lines, net: two(net), tax: two(tax), gross: inv.wrongGross || two(net + tax) };
}

function ubl(inv) {
  const { lines, net, tax, gross } = sums(inv);
  const root = inv.credit ? 'CreditNote' : 'Invoice';
  const [qtyTag, typeTag] = inv.credit ? ['CreditedQuantity', 'CreditNoteTypeCode'] : ['InvoicedQuantity', 'InvoiceTypeCode'];
  const a = (tag, v) => `<cbc:${tag} currencyID="${inv.cur}">${v}</cbc:${tag}>`;
  const party = (p) => `<cac:Party><cac:PostalAddress><cbc:StreetName>${x(p.street)}</cbc:StreetName><cbc:CityName>${x(p.city)}</cbc:CityName><cbc:PostalZone>${p.zip}</cbc:PostalZone><cac:Country><cbc:IdentificationCode>${p.country}</cbc:IdentificationCode></cac:Country></cac:PostalAddress><cac:PartyTaxScheme><cbc:CompanyID>${p.vat}</cbc:CompanyID><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:PartyTaxScheme><cac:PartyLegalEntity><cbc:RegistrationName>${x(p.name)}</cbc:RegistrationName></cac:PartyLegalEntity></cac:Party>`;
  const cat = (tag) => `<cac:${tag}><cbc:ID>S</cbc:ID><cbc:Percent>${inv.rate}</cbc:Percent><cac:TaxScheme><cbc:ID>VAT</cbc:ID></cac:TaxScheme></cac:${tag}>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<${root} xmlns="urn:oasis:names:specification:ubl:schema:xsd:${root}-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2"><cbc:CustomizationID>${inv.profile}</cbc:CustomizationID>${inv.profileId ? `<cbc:ProfileID>${inv.profileId}</cbc:ProfileID>` : ''}<cbc:ID>${inv.no}</cbc:ID><cbc:IssueDate>${inv.date}</cbc:IssueDate>${inv.credit ? '' : `<cbc:DueDate>${inv.due}</cbc:DueDate>`}<cbc:${typeTag}>${inv.credit ? 381 : 380}</cbc:${typeTag}><cbc:DocumentCurrencyCode>${inv.cur}</cbc:DocumentCurrencyCode><cac:AccountingSupplierParty>${party(inv.seller)}</cac:AccountingSupplierParty><cac:AccountingCustomerParty>${party(inv.buyer)}</cac:AccountingCustomerParty><cac:PaymentMeans><cbc:PaymentMeansCode>58</cbc:PaymentMeansCode><cbc:PaymentID>${inv.no}</cbc:PaymentID>${inv.cur === 'EUR' ? `<cac:PayeeFinancialAccount><cbc:ID>${inv.iban || IBAN}</cbc:ID></cac:PayeeFinancialAccount>` : ''}</cac:PaymentMeans><cac:TaxTotal>${a('TaxAmount', tax)}<cac:TaxSubtotal>${a('TaxableAmount', net)}${a('TaxAmount', tax)}${cat('TaxCategory')}</cac:TaxSubtotal></cac:TaxTotal><cac:LegalMonetaryTotal>${a('LineExtensionAmount', net)}${a('TaxExclusiveAmount', net)}${a('TaxInclusiveAmount', gross)}${a('PayableAmount', gross)}</cac:LegalMonetaryTotal>${lines.map((l, i) => `<cac:${root}Line><cbc:ID>${i + 1}</cbc:ID><cbc:${qtyTag} unitCode="C62">${l.qty}</cbc:${qtyTag}>${a('LineExtensionAmount', l.net)}<cac:Item><cbc:Name>${x(l.name)}</cbc:Name>${cat('ClassifiedTaxCategory')}</cac:Item><cac:Price>${a('PriceAmount', l.price)}</cac:Price></cac:${root}Line>`).join('')}</${root}>`;
}

function cii(inv) {
  const { lines, net, tax, gross } = sums(inv);
  const day = (d) => `<udt:DateTimeString format="102">${d.replace(/-/g, '')}</udt:DateTimeString>`;
  const party = (tag, p) => `<ram:${tag}><ram:Name>${x(p.name)}</ram:Name><ram:PostalTradeAddress><ram:PostcodeCode>${p.zip}</ram:PostcodeCode><ram:LineOne>${x(p.street)}</ram:LineOne><ram:CityName>${x(p.city)}</ram:CityName><ram:CountryID>${p.country}</ram:CountryID></ram:PostalTradeAddress><ram:SpecifiedTaxRegistration><ram:ID schemeID="VA">${p.vat}</ram:ID></ram:SpecifiedTaxRegistration></ram:${tag}>`;
  const cat = `<ram:TypeCode>VAT</ram:TypeCode>`;
  return `<?xml version="1.0" encoding="UTF-8"?>
<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100"><rsm:ExchangedDocumentContext><ram:GuidelineSpecifiedDocumentContextParameter><ram:ID>${inv.profile}</ram:ID></ram:GuidelineSpecifiedDocumentContextParameter></rsm:ExchangedDocumentContext><rsm:ExchangedDocument><ram:ID>${inv.no}</ram:ID><ram:TypeCode>380</ram:TypeCode><ram:IssueDateTime>${day(inv.date)}</ram:IssueDateTime></rsm:ExchangedDocument><rsm:SupplyChainTradeTransaction>${lines.map((l, i) => `<ram:IncludedSupplyChainTradeLineItem><ram:AssociatedDocumentLineDocument><ram:LineID>${i + 1}</ram:LineID></ram:AssociatedDocumentLineDocument><ram:SpecifiedTradeProduct><ram:Name>${x(l.name)}</ram:Name></ram:SpecifiedTradeProduct><ram:SpecifiedLineTradeAgreement><ram:NetPriceProductTradePrice><ram:ChargeAmount>${l.price}</ram:ChargeAmount></ram:NetPriceProductTradePrice></ram:SpecifiedLineTradeAgreement><ram:SpecifiedLineTradeDelivery><ram:BilledQuantity unitCode="C62">${l.qty}</ram:BilledQuantity></ram:SpecifiedLineTradeDelivery><ram:SpecifiedLineTradeSettlement><ram:ApplicableTradeTax>${cat}<ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>${inv.rate}</ram:RateApplicablePercent></ram:ApplicableTradeTax><ram:SpecifiedTradeSettlementLineMonetarySummation><ram:LineTotalAmount>${l.net}</ram:LineTotalAmount></ram:SpecifiedTradeSettlementLineMonetarySummation></ram:SpecifiedLineTradeSettlement></ram:IncludedSupplyChainTradeLineItem>`).join('')}<ram:ApplicableHeaderTradeAgreement>${party('SellerTradeParty', inv.seller)}${party('BuyerTradeParty', inv.buyer)}</ram:ApplicableHeaderTradeAgreement><ram:ApplicableHeaderTradeDelivery/><ram:ApplicableHeaderTradeSettlement><ram:PaymentReference>${inv.no}</ram:PaymentReference><ram:InvoiceCurrencyCode>${inv.cur}</ram:InvoiceCurrencyCode><ram:SpecifiedTradeSettlementPaymentMeans><ram:TypeCode>58</ram:TypeCode><ram:PayeePartyCreditorFinancialAccount><ram:IBANID>${IBAN}</ram:IBANID></ram:PayeePartyCreditorFinancialAccount></ram:SpecifiedTradeSettlementPaymentMeans><ram:ApplicableTradeTax><ram:CalculatedAmount>${tax}</ram:CalculatedAmount>${cat}<ram:BasisAmount>${net}</ram:BasisAmount><ram:CategoryCode>S</ram:CategoryCode><ram:RateApplicablePercent>${inv.rate}</ram:RateApplicablePercent></ram:ApplicableTradeTax><ram:SpecifiedTradePaymentTerms><ram:DueDateDateTime>${day(inv.due)}</ram:DueDateDateTime></ram:SpecifiedTradePaymentTerms><ram:SpecifiedTradeSettlementHeaderMonetarySummation><ram:LineTotalAmount>${net}</ram:LineTotalAmount><ram:TaxBasisTotalAmount>${net}</ram:TaxBasisTotalAmount><ram:TaxTotalAmount currencyID="${inv.cur}">${tax}</ram:TaxTotalAmount><ram:GrandTotalAmount>${gross}</ram:GrandTotalAmount><ram:DuePayableAmount>${gross}</ram:DuePayableAmount></ram:SpecifiedTradeSettlementHeaderMonetarySummation></ram:ApplicableHeaderTradeSettlement></rsm:SupplyChainTradeTransaction></rsm:CrossIndustryInvoice>`;
}

const P = (name, street, zip, city, country, vat) => ({ name, street, zip, city, country, vat });
const me = P('Beispielkunde GmbH', 'Musterallee 1', '12345', 'Musterstadt', 'DE', 'DE123456789');
const office = P('Beispiel Bürobedarf GmbH', 'Musterweg 4', '12345', 'Musterstadt', 'DE', 'DE111111111');
const print = P('Druckerei Mustermann', 'Beispielstraße 9', '54321', 'Beispielhausen', 'DE', 'DE222222222');
const conseil = P('Exemple Conseil SARL', 'Rue de l’Exemple 7', '75000', 'Paris', 'FR', 'FR00111111111');
const dubai = P('Sample Trading FZE', 'Example Road 12', '00000', 'Dubai', 'AE', '100000000000003');
const riyadh = P('مؤسسة المثال للتجارة', 'شارع المثال', '12345', 'الرياض', 'SA', '300000000000003');
const XR = 'urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0';
const paper = { no: 'RE-2026-1187', date: '2026-12-03', due: '2026-12-17', cur: 'EUR', rate: '19', profile: XR, seller: office, buyer: me, lines: [['Kopierpapier A4, 80 g', '40', '4.29'], ['Ordner, breit', '25', '2.15']] };

const files = {
  'RE-2026-1187.xml': ubl(paper),
  'RE-2026-1187 (Kopie).xml': ubl(paper),
  'Gutschrift-0092.xml': ubl({ ...paper, no: 'GS-2026-0092', date: '2026-12-10', credit: true, lines: [['Ordner, breit', '5', '2.15']] }),
  'druck_4410.xml': cii({ no: '4410', date: '2026-12-08', due: '2027-01-07', cur: 'EUR', rate: '19', profile: XR, seller: print, buyer: me, lines: [['Prospekte, 8 Seiten', '2000', '0.187'], ['Versand', '1', '24.90']] }),
  'druck_4431.xml': cii({ no: '4431', date: '2026-12-15', due: '2027-01-14', cur: 'EUR', rate: '19', profile: XR, seller: print, buyer: me, lines: [['Visitenkarten', '500', '0.09']], wrongGross: '55.35' }),
  'facture-F2026-311.xml': cii({ no: 'F2026-311', date: '2026-12-11', due: '2027-01-10', cur: 'EUR', rate: '20', profile: 'urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended', seller: conseil, buyer: me, lines: [['Conseil, journée', '2', '640.00']] }),
  'INV-AE-5521.xml': ubl({ no: 'INV-5521', date: '2026-12-14', due: '2027-01-13', cur: 'AED', rate: '5', profile: 'urn:peppol:pint:billing-1@ae-1', seller: dubai, buyer: me, lines: [['Packaging samples', '12', '85.00'], ['Air freight', '1', '430.00']] }),
  'SA-00073.xml': ubl({ no: 'SA-00073', date: '2026-12-16', due: '2027-01-15', cur: 'SAR', rate: '15', profile: 'reporting:1.0', profileId: 'reporting:1.0', seller: riyadh, buyer: me, lines: [['تصميم مواد عرض', '1', '1800.00'], ['ترجمة', '6', '95.00']] }),
  'papier_1203.xml': ubl({ ...paper, no: 'RE-2026-1203', date: '2026-12-18', due: '2027-01-02', iban: 'DE89370400440532013001', lines: [['Druckertoner schwarz', '3', '58.40']] }),
};
await writeFile(new URL('../samples/samples.zip', import.meta.url), zipSync(Object.fromEntries(Object.entries(files).map(([k, v]) => [k, [strToU8(v), { mtime: '2026-12-26T00:00:00Z' }]]))));
console.log(`samples.zip: ${Object.keys(files).length} invoices`);
