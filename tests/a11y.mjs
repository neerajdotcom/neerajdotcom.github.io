// Counters, 320px overflow, reel boxes, 44px targets, text contrast and minimum text size.
// Contrast is approximate: graphics, gradients and ancestor opacity are not measured.
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const url = pathToFileURL(resolve(process.argv[2] ?? '.', 'index.html')).href;
const figures = '5+ 500+ 95% 3';
const failed = [];
const browser = await chromium.launch();

async function open(options) {
  const page = await browser.newPage(options);
  await page.route(/^https?:/, (r) => r.abort());
  await page.goto(url);
  return page;
}
const counters = (page) => page.$$eval('.hs-num', (n) => n.map((e) => e.textContent).join(' '));
async function expectFigures(label, options, wait) {
  const page = await open(options);
  await page.waitForTimeout(wait);
  const got = await counters(page);
  if (got !== figures) failed.push(`counters ${label}: "${got}"`);
  await page.close();
}
await expectFigures('without JavaScript', { javaScriptEnabled: false }, 0);
await expectFigures('with reduced motion', { reducedMotion: 'reduce' }, 0);
await expectFigures('after the count-up', { reducedMotion: 'no-preference' }, 2500);

for (const width of [320, 390, 1200]) {
  const page = await open({ viewport: { width, height: 800 }, reducedMotion: 'reduce' });
  await page.waitForTimeout(300);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  if (overflow > 0) failed.push(`${width}px: page overflows by ${overflow}px`);

  // Figures and labels must stay inside their reel box.
  const spills = await page.$$eval('.reel .cell', (cells) => cells
    .filter((c) => c.scrollWidth > c.clientWidth + 1)
    .map((c) => `"${c.textContent.trim().replace(/\s+/g, ' ')}" ${c.scrollWidth}px in ${c.clientWidth}px`));
  failed.push(...spills.map((s) => `${width}px: reel box overflow ${s}`));

  const audit = () => page.evaluate(() => {
    const out = [];
    const scope = document.querySelector('#detail.open') ?? document.body;
    const label = (e) => `${e.tagName.toLowerCase()} "${e.textContent.trim().slice(0, 24)}"`;
    for (const e of scope.querySelectorAll('a[href],button')) {
      const r = e.getBoundingClientRect();
      if (!r.width || (scope === document.body && e.closest('#detail'))) continue;
      if (r.width < 43.5 || r.height < 43.5) out.push(`small target ${label(e)} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    const rgb = (c) => c.match(/[\d.]+/g).map(Number);
    const lum = (c) => {
      const [r, g, b] = c.map((x) => (x /= 255) <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    for (const e of scope.querySelectorAll('*')) {
      if (![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
      if (!e.getClientRects().length || e.closest('svg,[aria-hidden="true"],.fps-view')) continue;
      if (scope === document.body && e.closest('#detail')) continue;
      let bg;
      for (let n = e; n && !bg; n = n.parentElement) {
        const c = rgb(getComputedStyle(n).backgroundColor);
        if (c.length === 3 || c[3] > 0.5) bg = c.slice(0, 3);
      }
      bg ??= [11, 12, 16];
      const style = getComputedStyle(e);
      const color = rgb(style.color);
      const fg = color.slice(0, 3).map((v, i) => v * (color[3] ?? 1) + bg[i] * (1 - (color[3] ?? 1)));
      const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
      const size = parseFloat(style.fontSize);
      const large = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700);
      const ratio = (hi + 0.05) / (lo + 0.05);
      if (ratio < (large ? 3 : 4.5)) out.push(`low contrast ${label(e)} ${ratio.toFixed(2)}:1`);
      if (size < 11) out.push(`small text ${label(e)} ${size.toFixed(1)}px`);
    }
    return out;
  });

  const found = await audit();
  const routes = await page.$$eval('a[href^="#/"]', (links) => [...new Set(links.map((a) => a.hash))]);
  for (const hash of routes) {
    await page.evaluate((h) => new Promise((done) => {
      addEventListener('hashchange', done, { once: true });
      location.hash = h;
    }), hash);
    found.push(...await audit());
  }
  failed.push(...[...new Set(found)].map((f) => `${width}px: ${f}`));
  await page.close();
}
await browser.close();

const summary = [`Accessibility: ${failed.length ? 'FAIL' : 'PASS'}`,
  ...failed.slice(0, 20).map((f) => `- ${f}`),
  ...(failed.length > 20 ? [`- ...and ${failed.length - 20} more`] : [])].join('\n');
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n\n');
process.exitCode = failed.length ? 1 : 0;
