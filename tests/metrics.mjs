// Every mention of a headline metric must match the one value below.
// Reads the rendered page, its meta description and every hash-route detail view.
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const metrics = [
  { name: 'years', expected: '5+', pattern: /(\d+(?:\.\d+)?\+?)\s*(?:yrs|years)\b/gi },
  { name: 'titles shipped', expected: '500', pattern: /(\d+)\+?(?:-title\b|\s+titles (?:shipped|delivered))/gi },
  { name: 'on-time rate', expected: '95', pattern: /(\d+(?:\.\d+)?)\s*%\s*on[- ]time/gi },
];

const browser = await chromium.launch();
const page = await browser.newPage({ reducedMotion: 'reduce', viewport: { width: 1440, height: 900 } });
await page.route(/^https?:/, (r) => r.abort());
await page.goto(pathToFileURL(resolve(process.argv[2] ?? '.', 'index.html')).href);
await page.waitForTimeout(500); // hero counters finish at once with reduced motion

let text = await page.evaluate(() =>
  `${document.querySelector('meta[name=description]')?.content}\n${document.body.textContent}`);
// textContent glues counters to their labels, so add the visible layout's line breaks too.
text += '\n' + await page.evaluate(() => document.body.innerText);
const routes = await page.$$eval('a[href^="#/"]', (links) => [...new Set(links.map((a) => a.hash))]);
for (const hash of routes) {
  await page.evaluate((h) => new Promise((done) => {
    addEventListener('hashchange', done, { once: true });
    location.hash = h;
  }), hash);
  text += '\n' + await page.locator('#dvContent').innerText();
}
await browser.close();

const lines = [];
let failed = false;
for (const { name, expected, pattern } of metrics) {
  const found = [...text.matchAll(pattern)].map((m) => m[1]);
  const wrong = [...new Set(found.filter((v) => v !== expected))];
  const ok = found.length > 0 && wrong.length === 0;
  failed ||= !ok;
  lines.push(`- ${ok ? 'PASS' : 'FAIL'} ${name} = ${expected} (${found.length} mentions)` +
    (wrong.length ? `, also found: ${wrong.join(', ')}` : ''));
}
const summary = [`Metric consistency: ${failed ? 'FAIL' : 'PASS'}`, ...lines].join('\n');
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n\n');
process.exitCode = failed ? 1 : 0;
