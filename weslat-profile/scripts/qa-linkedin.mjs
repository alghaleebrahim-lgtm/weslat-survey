// QA for the LinkedIn carousel: 12 slides of 1080 × 1350 px, nothing under 22px, no overflow, forbidden words.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'src/linkedin.html');
const pdf = path.join(root, 'dist/Weslat-Profile.pdf');
const problems = [];

// 1. Forbidden content (visible text only)
const text = fs.readFileSync(src, 'utf8').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ');
const forbidden = ['شحنتك', 'وعدنا', 'إرسالية', 'إرساليات', 'الدفع عند الاستلام', 'تأمين', 'التجارة الإلكترونية',
  'بورتسودان', 'أم درمان', 'عطبرة', 'كسلا', 'مدني', 'الخرطوم', 'مصعب', 'إبراهيم', 'إدريس', 'الغالي'];
for (const w of forbidden) if (text.includes(w)) problems.push(`forbidden: «${w}»`);
for (const m of text.matchAll(/توصيل/g)) problems.push(`«توصيل» found near: ${text.slice(m.index - 15, m.index + 25)}`);

// 2. PDF: 12 pages of 1080 × 1350 px (810 × 1012.5 pt)
const info = execFileSync('pdfinfo', [pdf], { encoding: 'utf8' });
const pages = +info.match(/Pages:\s+(\d+)/)[1];
if (pages !== 12) problems.push(`PDF has ${pages} pages, expected 12`);
if (!/Page size:\s+810 x 101(2\.5|3\.04) pts/.test(info)) problems.push(`page size: ${info.match(/Page size:.*/)[0]}`);

// 3. Layout: nothing under 22px, nothing outside the slide or into the footer
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 1350 } });
await page.goto(pathToFileURL(src).href, { waitUntil: 'networkidle' });
await page.evaluate(() => document.fonts.ready);
problems.push(...(await page.evaluate(() => {
  const out = [];
  document.querySelectorAll('section.slide').forEach((s, i) => {
    const P = s.getBoundingClientRect();
    const foot = s.querySelector('.foot');
    const footTop = foot ? foot.getBoundingClientRect().top : P.bottom;
    for (const e of s.querySelectorAll('*')) {
      if (e.closest('svg') || ![...e.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim())) continue;
      const r = e.getBoundingClientRect();
      const fs = parseFloat(getComputedStyle(e).fontSize);
      const lbl = `s${String(i + 1).padStart(2, '0')}: ${e.textContent.trim().slice(0, 28)}`;
      if (fs < 21.9) out.push(`${lbl} — ${fs}px text`);
      if (r.left < P.left || r.right > P.right || r.bottom > P.bottom) out.push(`${lbl} — outside slide`);
      if (!e.closest('.foot') && r.bottom > footTop - 8) out.push(`${lbl} — runs into footer`);
    }
  });
  return out;
})));
await browser.close();

if (problems.length) { for (const p of problems) console.log(`  ✗ ${p}`); process.exitCode = 1; }
else console.log('  ✓ LinkedIn carousel: 12 slides of 1080×1350, text ≥ 22px, no overflow, no forbidden words\nQA passed.');
