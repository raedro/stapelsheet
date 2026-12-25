# StapelSheet

Turns a pile of XML e-invoices into one Excel workbook, inside the browser.

**Live:** https://raedro.github.io/stapelsheet/ (English), [Deutsch](https://raedro.github.io/stapelsheet/de/), [العربية](https://raedro.github.io/stapelsheet/ar/)

Reads UBL and CII invoices: XRechnung, ZUGFeRD 1 and 2, Factur-X, Peppol BIS, PINT AE (UAE) and ZATCA (Saudi Arabia), as XML, as PDF with embedded XML, or in a ZIP.

## How it works

There is no server. `index.html` loads `js/app.js`, which reads files with these modules:

| File | Job |
| --- | --- |
| `js/parse.js` | UBL and CII to one plain invoice object |
| `js/pdf.js` | Pulls the XML out of ZUGFeRD and Factur-X PDFs (pdf.js) |
| `js/checks.js` | Arithmetic, missing fields, IBAN, duplicates |
| `js/workbook.js`, `js/xlsx.js` | The workbook and the .xlsx writer |
| `js/license.js` | Lemon Squeezy licence keys |
| `js/config.js` | Price, checkout link, contact address |

The content security policy allows connections only to this site and to the licence service, so the page cannot send invoice data anywhere else.

The checks are plausibility checks. They are not an official EN 16931, KoSIT or ZATCA validation.

## Work on it

```
npm install
npm test
npm run build    # rewrites the HTML pages from tools/content.mjs and tools/guides.mjs
npm run serve    # http://localhost:4173
```

Edit the text in `tools/content.mjs`, `tools/guides.mjs` or `js/strings.js`, never in the built HTML.

## What it was tested against

On 26 December 2026 every UBL and CII file in these public sets could be read: the 95 invoices of the KoSIT XRechnung test suite, the 30 official PINT AE examples, and the ZUGFeRD community corpus apart from one deliberately broken PDF. Twelve sample files from the ZATCA SDK were read as well. FatturaPA (Italy) is not supported.

## Start selling

1. Create a Lemon Squeezy store and a €49 product with licence keys switched on and an activation limit of 3.
2. Put its checkout link and numeric product ID in `js/config.js`.
3. Run `npm run build`, commit and push.

Until then the buy button opens an order email.

## Rights

© 2026. All rights reserved. Bundled components keep their own licences, see `vendor/LICENSES.txt`.
