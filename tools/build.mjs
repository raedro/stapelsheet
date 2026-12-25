// Writes index.html, de/index.html, ar/index.html and sitemap.xml: npm run build
import { mkdir, writeFile } from 'node:fs/promises';
import { PAGES } from './content.mjs';
import { GUIDES } from './guides.mjs';
import { STRINGS } from '../js/strings.js';
import { CONFIG } from '../js/config.js';

const root = new URL('../', import.meta.url);
const e = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const CSP = "default-src 'none'; script-src 'self'; worker-src 'self' blob:; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self' https://api.lemonsqueezy.com; base-uri 'none'; form-action 'none'";

export function page(lang) {
  const p = PAGES[lang]; const s = STRINGS[lang];
  const base = p.path ? '../' : './';
  const alternates = Object.entries(PAGES).map(([l, x]) => `<link rel="alternate" hreflang="${l}" href="${CONFIG.site}${x.path}">`).join('\n');
  const ld = JSON.stringify({ '@context': 'https://schema.org', '@type': 'SoftwareApplication', name: 'StapelSheet', applicationCategory: 'BusinessApplication', operatingSystem: 'Web', url: CONFIG.site + p.path, description: p.description, offers: { '@type': 'Offer', price: '49', priceCurrency: 'EUR' } }).replace(/</g, '\\u003c');
  const plan = ([name, price, items], paid) => `<section class="plan${paid ? ' paid' : ''}"><h3>${e(name)}</h3><p class="amount"><bdi>${e(price)}</bdi></p><ul>${items.map((x) => `<li>${e(x)}</li>`).join('')}</ul>${paid ? `<a class="button primary" data-buy href="mailto:${CONFIG.email}">${e(s.buyMail.replace('{price}', CONFIG.price))}</a><button type="button" class="link" data-key>${e(s.haveKey)}</button>` : ''}</section>`;
  return `<!doctype html>
<html lang="${lang}" dir="${p.dir}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${CSP}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(p.title)}</title>
<meta name="description" content="${e(p.description)}">
<link rel="canonical" href="${CONFIG.site}${p.path}">
${alternates}
<link rel="alternate" hreflang="x-default" href="${CONFIG.site}">
<meta property="og:title" content="${e(p.h1)}">
<meta property="og:description" content="${e(p.description)}">
<meta property="og:url" content="${CONFIG.site}${p.path}">
<meta name="referrer" content="no-referrer">
<link rel="icon" href="${base}icon.svg" type="image/svg+xml">
<link rel="preload" href="${base}fonts/${lang === 'ar' ? 'arabic' : 'sans'}-700.woff2" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="${base}css/site.css">
<script type="application/ld+json">${ld}</script>
</head>
<body data-base="${base}">
<header class="site">
<a class="logo" href="${base}${p.path}"><img src="${base}icon.svg" alt="" width="28" height="28"><span>StapelSheet</span></a>
<nav><a href="${base}${p.path}${GUIDES[lang].slug}/">${e(GUIDES[lang].nav)}</a><a href="#price">${e(p.nav.price)}</a><a href="#faq">${e(p.nav.faq)}</a>${Object.entries(PAGES).filter(([l]) => l !== lang).map(([l, x]) => `<a href="${base}${x.path}" lang="${l}" hreflang="${l}">${e(x.label)}</a>`).join('')}</nav>
</header>
<main>
<section class="hero">
<div class="pitch"><h1>${e(p.h1)}</h1><p class="lead">${e(p.lead)}</p></div>
<div class="stack">
<button type="button" id="drop"><span class="big">${e(s.drop)}</span><span class="button primary">${e(s.choose)}</span><span class="formats">${e(p.formats)}</span></button>
<input type="file" id="file" multiple accept=".xml,.pdf,.zip" hidden aria-label="${e(s.choose)}">
</div>
<button type="button" class="link" id="sample">${e(p.sample)}</button>
</section>
<p id="progress" role="status"></p>
<section id="results"></section>
<section class="about"><h2>${e(p.getTitle)}</h2><dl class="tabs">${p.get.map(([a, b]) => `<div><dt>${e(a)}</dt><dd>${e(b)}</dd></div>`).join('')}</dl></section>
<section class="about"><h2>${e(p.whenTitle)}</h2><p class="sub">${e(p.whenLead)}</p><ul class="dates">${p.when.map(([c, d, t, u]) => `<li><h3>${e(c)}</h3><p class="day">${e(d)}</p><p>${e(t)} <a href="${e(u)}" rel="noopener">${e(p.source)}</a></p></li>`).join('')}</ul></section>
<section class="about" id="price"><h2>${e(p.priceTitle)}</h2><div class="plans">${plan(p.free, false)}${plan(p.paid, true)}</div></section>
<section class="about" id="faq"><h2>${e(p.faqTitle)}</h2>${p.faq.map(([q, a]) => `<details><summary>${e(q)}</summary><p>${e(a)}</p></details>`).join('')}</section>
</main>
<footer class="site"><a href="mailto:${CONFIG.email}">${e(p.contact)}: <bdi>${CONFIG.email}</bdi></a><a href="${base}vendor/LICENSES.txt">${e(p.licences)}</a></footer>
<script type="module" src="${base}js/app.js"></script>
</body>
</html>
`;
}

function guide(lang) {
  const p = PAGES[lang]; const g = GUIDES[lang];
  const home = '../'; const base = p.path ? '../../' : '../';
  const url = (l) => `${CONFIG.site}${PAGES[l].path}${GUIDES[l].slug}/`;
  return `<!doctype html>
<html lang="${lang}" dir="${p.dir}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; base-uri 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${e(g.title)} | StapelSheet</title>
<meta name="description" content="${e(g.description)}">
<link rel="canonical" href="${url(lang)}">
${Object.keys(GUIDES).map((l) => `<link rel="alternate" hreflang="${l}" href="${url(l)}">`).join('\n')}
<link rel="icon" href="${base}icon.svg" type="image/svg+xml">
<link rel="stylesheet" href="${base}css/site.css">
</head>
<body>
<header class="site"><a class="logo" href="${home}"><img src="${base}icon.svg" alt="" width="28" height="28"><span>StapelSheet</span></a></header>
<main class="guide"><h1>${e(g.title)}</h1><p class="lead">${e(g.intro)}</p>
${g.sections.map(([h, ps]) => `<h2>${e(h)}</h2>${ps.map((x) => `<p>${e(x)}</p>`).join('')}`).join('\n')}
<p><a class="button primary" href="${home}">${e(g.cta)}</a></p></main>
<footer class="site"><a href="mailto:${CONFIG.email}">${e(p.contact)}: <bdi>${CONFIG.email}</bdi></a></footer>
</body>
</html>
`;
}

for (const [lang, p] of Object.entries(PAGES)) {
  const dir = `${p.path}${GUIDES[lang].slug}/`;
  await mkdir(new URL(dir, root), { recursive: true });
  await writeFile(new URL(`${dir}index.html`, root), guide(lang));
  await mkdir(new URL(p.path || './', root), { recursive: true });
  await writeFile(new URL(`${p.path}index.html`, root), page(lang));
}
await writeFile(new URL('sitemap.xml', root), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${Object.entries(PAGES).flatMap(([l, p]) => [p.path, `${p.path}${GUIDES[l].slug}/`]).map((u) => `<url><loc>${CONFIG.site}${u}</loc></url>`).join('')}</urlset>\n`);
console.log('Built', Object.keys(PAGES).join(', '));
