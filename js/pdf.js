// Pulls the embedded invoice XML out of a ZUGFeRD / Factur-X PDF.
import { InvoiceError } from './parse.js';

const KNOWN = ['factur-x.xml', 'zugferd-invoice.xml', 'xrechnung.xml', 'cii.xml'];

/** pdfjs is passed in so the page can load it only when a PDF is dropped. */
export async function invoiceXmlFromPdf(pdfjs, bytes) {
  const task = pdfjs.getDocument({ data: bytes, verbosity: 0, isEvalSupported: false });
  try {
    let doc;
    try {
      doc = await task.promise;
    } catch (err) {
      throw new InvoiceError(err?.name === 'PasswordException' ? 'pdf-password' : 'pdf-broken');
    }
    const attachments = [...((await doc.getAttachments()) || new Map()).entries()]
      .map(([id, a]) => ({ id, name: String(a.filename || a.rawFilename || id).toLowerCase() }))
      .filter((a) => a.name.endsWith('.xml'));
    const pick = attachments.find((a) => KNOWN.includes(a.name)) || attachments[0];
    if (!pick) throw new InvoiceError('pdf-no-xml');
    const content = await doc.getAttachmentContent(pick.id);
    const data = content instanceof Uint8Array ? content : content?.content;
    if (!data?.length) throw new InvoiceError('pdf-no-xml');
    return data;
  } finally {
    await task.destroy();
  }
}
