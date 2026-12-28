// Link check: page anchors, hash routes, local files and external URLs.
// Fails on a missing anchor/route/file or an external 404/410.
// Any other external problem (403, 429, timeout...) is listed as "unverified".
import { appendFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(process.argv[2] ?? '.');
const failed = [];
const unverified = [];
const external = new Set();
const routes = new Set();

const browser = await chromium.launch();
const page = await browser.newPage();
await page.route(/^https?:/, (r) => r.abort()); // only the local DOM is needed here
await page.goto(pathToFileURL(resolve(root, 'index.html')).href);

const hrefs = (scope) =>
  page.$$eval(`${scope} a[href]`, (links) => links.map((a) => a.getAttribute('href')));

async function sort(href) {
  if (href.startsWith('#/')) routes.add(href);
  else if (href.startsWith('#')) {
    const id = href.slice(1);
    if (id && !(await page.evaluate((i) => !!document.getElementById(i), id)))
      failed.push(`${href}: no element with this id`);
  } else if (/^https?:/.test(href)) external.add(href);
  else if (!/^(mailto|tel):/.test(href)) {
    if (!existsSync(resolve(root, href.split(/[?#]/)[0]))) failed.push(`${href}: file missing`);
  }
}

for (const href of await hrefs('body')) await sort(href);
if (!routes.size && !external.size) failed.push('no links found: the checker is broken');

for (const route of [...routes]) {
  await page.evaluate((hash) => new Promise((done) => {
    addEventListener('hashchange', done, { once: true });
    location.hash = hash;
  }), route);
  const title = await page.evaluate(() =>
    document.querySelector('#detail.open h1')?.textContent.trim());
  if (!title) failed.push(`${route}: detail view is empty`);
  else for (const href of await hrefs('#dvContent')) await sort(href);
}
await browser.close();

async function status(url) {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
      await res.body?.cancel();
      return res.status;
    } catch (err) {
      if (attempt === 2) return err.cause?.code ?? err.name;
    }
  }
}

await Promise.all([...external].map(async (url) => {
  const code = await status(url);
  if (code === 404 || code === 410) failed.push(`${code} ${url}`);
  else if (!(code >= 200 && code < 400)) unverified.push(`${code} ${url}`);
}));

const list = (title, items) =>
  items.length ? [`${title} (${items.length}):`, ...items.slice(0, 11).map((i) => `- ${i}`),
    ...(items.length > 11 ? [`- ...and ${items.length - 11} more`] : [])] : [];
const summary = [
  `Link check: ${failed.length ? 'FAIL' : 'PASS'} (${routes.size} routes, ${external.size} external URLs)`,
  ...list('Failed', failed),
  ...list('Unverified', unverified),
].join('\n');
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n\n');
process.exitCode = failed.length ? 1 : 0;
