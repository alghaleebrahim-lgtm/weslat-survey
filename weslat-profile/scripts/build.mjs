// npm run build → dist/Weslat-Corporate-Profile-2026.pdf + preview/page-01.png … page-18.png
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'src/profile.html');
const pdfOut = path.join(root, 'dist/Weslat-Corporate-Profile-2026.pdf');
const previewDir = path.join(root, 'preview');

// 1. Sudan map (page 16) from Natural Earth data
execFileSync(process.execPath, [path.join(root, 'scripts/make-map.mjs')], { stdio: 'inherit' });

fs.mkdirSync(path.dirname(pdfOut), { recursive: true });
fs.mkdirSync(previewDir, { recursive: true });
for (const f of fs.readdirSync(previewDir)) if (/^page-\d+\.png$/.test(f)) fs.rmSync(path.join(previewDir, f));

const browser = await chromium.launch();
try {
  // A4 at 96 dpi
  const page = await browser.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 2 });
  await page.goto(pathToFileURL(src).href, { waitUntil: 'networkidle' });
  await page.evaluate(() => document.fonts.ready);

  // 2. PDF
  await page.pdf({ path: pdfOut, printBackground: true, preferCSSPageSize: true });

  // 3. PNG previews (2×)
  // Show one page at a time so fractional page heights never leak an edge of the neighbour.
  const sections = await page.$$('section.page');
  for (let i = 0; i < sections.length; i++) {
    await page.evaluate((n) => {
      document.querySelectorAll('section.page').forEach((s, j) => { s.style.display = j === n ? '' : 'none'; });
    }, i);
    const file = path.join(previewDir, `page-${String(i + 1).padStart(2, '0')}.png`);
    await page.screenshot({ path: file, clip: { x: 0, y: 0, width: 793.7, height: 1122.5 } });
  }
  await page.evaluate(() => document.querySelectorAll('section.page').forEach((s) => (s.style.display = '')));

  // 3b. Contact sheet: all pages side by side (6 × 3) to check the colour rhythm
  const sheetHtml = path.join(previewDir, '.contact-sheet.html');
  const imgs = sections.map((_, i) => `<img src="page-${String(i + 1).padStart(2, '0')}.png">`).join('');
  fs.writeFileSync(sheetHtml, `<body style="margin:0;background:#5b6270;display:grid;grid-template-columns:repeat(6,300px);gap:14px;padding:14px;width:max-content">${imgs.replace(/<img /g, '<img style="width:300px;display:block" ')}</body>`);
  const sheet = await browser.newPage({ viewport: { width: 1900, height: 800 }, deviceScaleFactor: 1.5 });
  await sheet.goto(pathToFileURL(sheetHtml).href, { waitUntil: 'networkidle' });
  await sheet.screenshot({ path: path.join(previewDir, 'contact-sheet.png'), fullPage: true });
  await sheet.close();
  fs.rmSync(sheetHtml);

  // 3c. Cover options (not in the PDF until one is chosen): preview/cover-A|B|C.png + covers-compare.png
  const coversSrc = path.join(root, 'src/covers.html');
  if (fs.existsSync(coversSrc)) {
    const cp = await browser.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 2 });
    await cp.goto(pathToFileURL(coversSrc).href, { waitUntil: 'networkidle' });
    await cp.evaluate(() => document.fonts.ready);
    const ids = await cp.$$eval('section[data-cover]', (xs) => xs.map((x) => x.dataset.cover));
    for (const id of ids) {
      await cp.evaluate((k) => document.querySelectorAll('section[data-cover]').forEach((x) => (x.style.display = x.dataset.cover === k ? '' : 'none')), id);
      await cp.screenshot({ path: path.join(previewDir, `cover-${id}.png`), clip: { x: 0, y: 0, width: 793.7, height: 1122.5 } });
    }
    await cp.close();
    const cmpHtml = path.join(previewDir, '.covers.html');
    fs.writeFileSync(cmpHtml, `<body style="margin:0;background:#5b6270;display:flex;gap:24px;padding:24px;width:max-content;font-family:sans-serif">${ids
      .map((id) => `<figure style="margin:0;color:#fff;text-align:center;font-size:22px"><img src="cover-${id}.png" style="width:560px;display:block"><figcaption style="padding-top:10px">Option ${id}</figcaption></figure>`)
      .join('')}</body>`);
    const cmp = await browser.newPage({ viewport: { width: 1800, height: 900 }, deviceScaleFactor: 1.5 });
    await cmp.goto(pathToFileURL(cmpHtml).href, { waitUntil: 'networkidle' });
    await cmp.screenshot({ path: path.join(previewDir, 'covers-compare.png'), fullPage: true });
    await cmp.close();
    fs.rmSync(cmpHtml);
    console.log(`Cover options: ${ids.map((i) => `cover-${i}.png`).join(', ')} + covers-compare.png in preview/`);
  }

  // 4. Missing photos report (photo slots fall back to a designed brand panel)
  const missing = await page.$$eval('section.page', (secs) =>
    secs.flatMap((s, i) =>
      [...s.querySelectorAll('[data-photo]')].filter((f) => !f.querySelector('img')).map((f) => ({ page: i + 1, file: f.dataset.photo })),
    ),
  );

  console.log(`PDF: ${path.relative(root, pdfOut)}`);
  console.log(`PNG previews: ${sections.length} pages + contact-sheet.png in preview/`);
  if (missing.length) {
    console.log('\nMissing photos (brand panel shown, or text-only leadership layout):');
    for (const m of missing) console.log(`  page ${String(m.page).padStart(2, '0')}: assets/photos/${m.file}`);
  } else {
    console.log('All photos present.');
  }

  // 5. Typographic edition (same text, font and colours; no graphics):
  //    dist/Weslat-Corporate-Profile-2026-Text.pdf + preview/text/page-XX.png + preview/text/contact-sheet.png
  const textSrc = path.join(root, 'src/profile-text.html');
  if (fs.existsSync(textSrc)) {
    const textPdf = path.join(root, 'dist/Weslat-Corporate-Profile-2026-Text.pdf');
    const textDir = path.join(previewDir, 'text');
    fs.mkdirSync(textDir, { recursive: true });
    const tp = await browser.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 2 });
    await tp.goto(pathToFileURL(textSrc).href, { waitUntil: 'networkidle' });
    await tp.evaluate(() => document.fonts.ready);
    await tp.pdf({ path: textPdf, printBackground: true, preferCSSPageSize: true });
    const n = await tp.$$eval('section.page', (xs) => xs.length);
    for (let i = 0; i < n; i++) {
      await tp.evaluate((k) => document.querySelectorAll('section.page').forEach((x, j) => (x.style.display = j === k ? '' : 'none')), i);
      await tp.screenshot({ path: path.join(textDir, `page-${String(i + 1).padStart(2, '0')}.png`), clip: { x: 0, y: 0, width: 793.7, height: 1122.5 } });
    }
    await tp.close();
    const tSheet = path.join(textDir, '.contact-sheet.html');
    fs.writeFileSync(tSheet, `<body style="margin:0;background:#5b6270;display:grid;grid-template-columns:repeat(6,300px);gap:14px;padding:14px;width:max-content">${Array.from({ length: n }, (_, i) => `<img style="width:300px;display:block" src="page-${String(i + 1).padStart(2, '0')}.png">`).join('')}</body>`);
    const ts = await browser.newPage({ viewport: { width: 1900, height: 800 }, deviceScaleFactor: 1.5 });
    await ts.goto(pathToFileURL(tSheet).href, { waitUntil: 'networkidle' });
    await ts.screenshot({ path: path.join(textDir, 'contact-sheet.png'), fullPage: true });
    await ts.close();
    fs.rmSync(tSheet);
    console.log(`Typographic edition: ${path.relative(root, textPdf)} + ${n} pages in preview/text/`);
  }

  // 6. Edition without the leadership page: same as the main profile, leadership page removed,
  //    footers renumbered → dist/Weslat-Corporate-Profile-2026-No-Leadership.pdf + preview/no-leadership/
  {
    const nlPdf = path.join(root, 'dist/Weslat-Corporate-Profile-2026-No-Leadership.pdf');
    const nlDir = path.join(previewDir, 'no-leadership');
    fs.mkdirSync(nlDir, { recursive: true });
    for (const f of fs.readdirSync(nlDir)) if (/\.png$/.test(f)) fs.rmSync(path.join(nlDir, f));
    const np = await browser.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 2 });
    await np.goto(pathToFileURL(src).href, { waitUntil: 'networkidle' });
    await np.evaluate(() => document.fonts.ready);
    const removed = await np.evaluate(() => {
      const leadership = [...document.querySelectorAll('section.page')].filter((s) => s.querySelector('.leaders'));
      leadership.forEach((s) => s.remove());
      document.querySelectorAll('section.page footer.footer > b').forEach((b, i) => (b.textContent = String(i + 2).padStart(2, '0')));
      return leadership.length;
    });
    if (removed !== 1) throw new Error(`expected exactly one leadership page, found ${removed}`);
    await np.pdf({ path: nlPdf, printBackground: true, preferCSSPageSize: true });
    const n = await np.$$eval('section.page', (xs) => xs.length);
    for (let i = 0; i < n; i++) {
      await np.evaluate((k) => document.querySelectorAll('section.page').forEach((x, j) => (x.style.display = j === k ? '' : 'none')), i);
      await np.screenshot({ path: path.join(nlDir, `page-${String(i + 1).padStart(2, '0')}.png`), clip: { x: 0, y: 0, width: 793.7, height: 1122.5 } });
    }
    await np.close();
    const nSheet = path.join(nlDir, '.contact-sheet.html');
    fs.writeFileSync(nSheet, `<body style="margin:0;background:#5b6270;display:grid;grid-template-columns:repeat(6,300px);gap:14px;padding:14px;width:max-content">${Array.from({ length: n }, (_, i) => `<img style="width:300px;display:block" src="page-${String(i + 1).padStart(2, '0')}.png">`).join('')}</body>`);
    const ns = await browser.newPage({ viewport: { width: 1900, height: 800 }, deviceScaleFactor: 1.5 });
    await ns.goto(pathToFileURL(nSheet).href, { waitUntil: 'networkidle' });
    await ns.screenshot({ path: path.join(nlDir, 'contact-sheet.png'), fullPage: true });
    await ns.close();
    fs.rmSync(nSheet);
    console.log(`No-leadership edition: ${path.relative(root, nlPdf)} (${n} pages) + preview/no-leadership/`);
  }

  // 7. Institutional Profile (organizations & companies): src/institutional.html
  //    → dist/Weslat-Institutional-Profile-2026.pdf + preview/institutional/ (pages + contact sheet)
  const instSrc = path.join(root, 'src/institutional.html');
  if (fs.existsSync(instSrc)) {
    const iPdf = path.join(root, 'dist/Weslat-Institutional-Profile-2026.pdf');
    const iDir = path.join(previewDir, 'institutional');
    fs.mkdirSync(iDir, { recursive: true });
    for (const f of fs.readdirSync(iDir)) if (/\.png$/.test(f)) fs.rmSync(path.join(iDir, f));
    const ip = await browser.newPage({ viewport: { width: 794, height: 1123 }, deviceScaleFactor: 2 });
    await ip.goto(pathToFileURL(instSrc).href, { waitUntil: 'networkidle' });
    await ip.evaluate(() => document.fonts.ready);
    await ip.pdf({ path: iPdf, printBackground: true, preferCSSPageSize: true });
    const n = await ip.$$eval('section.page', (xs) => xs.length);
    for (let i = 0; i < n; i++) {
      await ip.evaluate((k) => document.querySelectorAll('section.page').forEach((x, j) => (x.style.display = j === k ? '' : 'none')), i);
      await ip.screenshot({ path: path.join(iDir, `page-${String(i + 1).padStart(2, '0')}.png`), clip: { x: 0, y: 0, width: 793.7, height: 1122.5 } });
    }
    const iMissing = await ip.$$eval('[data-photo]', (fs_) => fs_.filter((f) => !f.querySelector('img')).map((f) => f.dataset.photo));
    await ip.close();
    const iSheet = path.join(iDir, '.contact-sheet.html');
    fs.writeFileSync(iSheet, `<body style="margin:0;background:#5b6270;display:grid;grid-template-columns:repeat(6,300px);gap:14px;padding:14px;width:max-content">${Array.from({ length: n }, (_, i) => `<img style="width:300px;display:block" src="page-${String(i + 1).padStart(2, '0')}.png">`).join('')}</body>`);
    const is = await browser.newPage({ viewport: { width: 1900, height: 800 }, deviceScaleFactor: 1.5 });
    await is.goto(pathToFileURL(iSheet).href, { waitUntil: 'networkidle' });
    await is.screenshot({ path: path.join(iDir, 'contact-sheet.png'), fullPage: true });
    await is.close();
    fs.rmSync(iSheet);
    console.log(`Institutional Profile: ${path.relative(root, iPdf)} (${n} pages) + preview/institutional/${iMissing.length ? `; missing photos: ${iMissing.join(', ')}` : ''}`);
  }

  // 8. LinkedIn carousel (1080 × 1350 px slides): src/linkedin.html
  //    → dist/Weslat-Profile.pdf + preview/linkedin/slide-XX.png + contact-sheet.png + cover-1200x627.png
  const liSrc = path.join(root, 'src/linkedin.html');
  if (fs.existsSync(liSrc)) {
    const liPdf = path.join(root, 'dist/Weslat-Profile.pdf');
    const liDir = path.join(previewDir, 'linkedin');
    fs.mkdirSync(liDir, { recursive: true });
    for (const f of fs.readdirSync(liDir)) if (/^slide-\d+\.png$/.test(f)) fs.rmSync(path.join(liDir, f));
    // 8a. Bake photo backgrounds (photo + lighting layers) into compact JPEGs, text hidden.
    const bakeDir = path.join(root, '.build');
    fs.mkdirSync(bakeDir, { recursive: true });
    const bp = await browser.newPage({ viewport: { width: 1200, height: 1350 }, deviceScaleFactor: 1.5 });
    await bp.goto(pathToFileURL(liSrc).href, { waitUntil: 'networkidle' });
    const bakes = await bp.$$eval('[data-bake]', (xs) => xs.map((x) => x.dataset.bake));
    for (const name of bakes) {
      const box = await bp.evaluate((name) => {
        const layers = document.querySelector(`[data-bake="${name}"]`);
        const slide = layers.closest('section');
        document.querySelectorAll('section').forEach((s) => (s.style.display = s === slide ? '' : 'none'));
        [...slide.children].forEach((c) => (c.style.visibility = c === layers ? '' : 'hidden'));
        const r = slide.getBoundingClientRect();
        return { x: r.left, y: r.top, width: 1080, height: 1350.72 };
      }, name);
      await bp.screenshot({ path: path.join(bakeDir, `linkedin-${name}.jpg`), type: 'jpeg', quality: 84, clip: box });
    }
    await bp.close();

    const lp = await browser.newPage({ viewport: { width: 1200, height: 1350 }, deviceScaleFactor: 1 });
    await lp.goto(pathToFileURL(liSrc).href, { waitUntil: 'networkidle' });
    await lp.evaluate((files) => {
      for (const [name, url] of files) document.querySelector(`[data-bake="${name}"]`).innerHTML = `<img class="bg-photo" src="${url}" alt="">`;
    }, bakes.map((n) => [n, pathToFileURL(path.join(bakeDir, `linkedin-${n}.jpg`)).href]));
    await lp.waitForLoadState('networkidle');
    await lp.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => {}))));
    await lp.evaluate(() => document.fonts.ready);
    await lp.pdf({ path: liPdf, printBackground: true, preferCSSPageSize: true });
    const n = await lp.$$eval('section.slide', (xs) => xs.length);
    const show = (sel, k) => lp.evaluate(([sel, k]) => {
      document.querySelectorAll('section.slide, section.wide').forEach((x) => (x.style.display = 'none'));
      const el = sel === 'slide' ? document.querySelectorAll('section.slide')[k] : document.querySelector('section.wide');
      el.style.display = '';
    }, [sel, k]);
    for (let i = 0; i < n; i++) {
      await show('slide', i);
      const bb = await lp.$eval('section.slide:not([style*="none"])', (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top }; });
      await lp.screenshot({ path: path.join(liDir, `slide-${String(i + 1).padStart(2, '0')}.png`), clip: { x: bb.x, y: bb.y, width: 1080, height: 1350 } });
    }
    await show('wide', 0);
    const wb = await lp.$eval('section.wide', (e) => { const r = e.getBoundingClientRect(); return { x: r.left, y: r.top }; });
    await lp.screenshot({ path: path.join(liDir, 'cover-1200x627.png'), clip: { x: wb.x, y: wb.y, width: 1200, height: 627 } });
    await lp.close();
    const lSheet = path.join(liDir, '.contact-sheet.html');
    fs.writeFileSync(lSheet, `<body style="margin:0;background:#5b6270;display:grid;grid-template-columns:repeat(6,288px);gap:14px;padding:14px;width:max-content">${Array.from({ length: n }, (_, i) => `<img style="width:288px;display:block" src="slide-${String(i + 1).padStart(2, '0')}.png">`).join('')}</body>`);
    const ls = await browser.newPage({ viewport: { width: 1900, height: 800 }, deviceScaleFactor: 1.5 });
    await ls.goto(pathToFileURL(lSheet).href, { waitUntil: 'networkidle' });
    await ls.screenshot({ path: path.join(liDir, 'contact-sheet.png'), fullPage: true });
    await ls.close();
    fs.rmSync(lSheet);
    console.log(`LinkedIn carousel: ${path.relative(root, liPdf)} (${n} slides) + preview/linkedin/ (slides, contact sheet, cover-1200x627.png)`);
  }
} finally {
  await browser.close();
}
