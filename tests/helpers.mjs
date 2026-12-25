import { readFile } from 'node:fs/promises';
import { DOMParser } from '@xmldom/xmldom';
import { unzipSync } from '../vendor/fflate.js';
import { parseInvoice, decodeXml } from '../js/parse.js';
import { checkInvoice, findDuplicates } from '../js/checks.js';

export const parse = (xml) => parseInvoice(new DOMParser().parseFromString(typeof xml === 'string' ? xml : decodeXml(xml), 'text/xml'));
export async function sampleEntries() {
  const zip = unzipSync(new Uint8Array(await readFile(new URL('../samples/samples.zip', import.meta.url))));
  const entries = Object.entries(zip).map(([file, bytes]) => { const inv = parse(bytes); return { file, inv, checks: checkInvoice(inv) }; });
  for (const [i, first] of findDuplicates(entries.map((e) => e.inv))) {
    entries[i].duplicateOf = first;
    entries[i].checks.push({ level: 'warn', code: 'duplicate', found: entries[first].file });
  }
  return entries;
}
