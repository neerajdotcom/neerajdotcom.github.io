// Counters, 320px overflow, reel boxes, 44px targets, text contrast, minimum text size,
// button press feedback, focus rings, paused off-screen animations,
// larger default text and the section menu.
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
await expectFigures('after load', { reducedMotion: 'no-preference' }, 2500);
// The figures are static: no frame may show a different value.
{
  const page = await browser.newPage();
  await page.route(/^https?:/, (r) => r.abort());
  await page.addInitScript(() => {
    window.seen = new Set();
    const read = () => {
      const got = [...document.querySelectorAll('.hs-num')].map((e) => e.textContent).join(' ');
      if (document.readyState !== 'loading') window.seen.add(got);
      requestAnimationFrame(read);
    };
    requestAnimationFrame(read);
  });
  await page.goto(url);
  await page.waitForTimeout(1600);
  const seen = await page.evaluate(() => [...window.seen]);
  if (seen.join('|') !== figures) failed.push(`counters changed after load: ${seen.length} values, first "${seen[0]}"`);
  await page.close();
}
// Phone length: shorter page, one disclosure for certificates, every menu jump lands with it shut or open.
for (const [width, height, limit] of [[320, 700, 12300], [390, 844, 11100]]) {
  const page = await open({ viewport: { width, height }, reducedMotion: 'reduce' });
  await page.waitForTimeout(300);
  const total = await page.evaluate(() => document.documentElement.scrollHeight);
  if (total > limit) failed.push(`${width}px: page is ${total}px, limit ${limit}px`);
  const btn = await page.$('#moreBtn');
  if (!btn) { failed.push(`${width}px: no certificate disclosure`); await page.close(); continue; }
  const state = () => page.evaluate(() => ({
    expanded: document.getElementById('moreBtn').getAttribute('aria-expanded'),
    shown: document.querySelector('#moreCerts li').checkVisibility(),
    items: document.querySelectorAll('.cert-list li').length,
    verify: [...document.querySelectorAll('.cert-list a')].filter((a) => a.checkVisibility()).length,
    tall: document.getElementById('moreBtn').getBoundingClientRect().height,
  }));
  const jumps = async (label) => {
    for (const id of await page.$$eval('#sectionMenu a', (a) => a.map((e) => e.getAttribute('href').slice(1)))) {
      await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
      await page.click('.menu-btn');
      await page.click(`#sectionMenu a[href="#${id}"]`);
      await page.waitForTimeout(150);
      const at = await page.evaluate((id) => ({ bar: document.querySelector('header.bar').getBoundingClientRect().bottom,
        head: document.querySelector(`#${id} h2`).getBoundingClientRect().top, end: scrollY + innerHeight >= document.documentElement.scrollHeight - 2 }), id);
      if (at.head < at.bar || (!at.end && at.head > at.bar + 90)) failed.push(`${width}px ${label}: #${id} heading lands at ${Math.round(at.head)}px under a ${Math.round(at.bar)}px header`);
    }
  };
  let s = await state();
  if (s.expanded !== 'false' || s.shown || s.items !== 9 || s.verify !== 2 || s.tall < 44) failed.push(`${width}px shut: ${JSON.stringify(s)}`);
  await jumps('shut');
  await page.click('#moreBtn');
  s = await state();
  if (s.expanded !== 'true' || !s.shown) failed.push(`${width}px open: ${JSON.stringify(s)}`);
  await jumps('open');
  await page.close();
}
{
  const page = await open({ viewport: { width: 390, height: 844 }, javaScriptEnabled: false });
  const plain = await page.evaluate(() => ({ button: !!document.getElementById('moreBtn')?.checkVisibility(), items: [...document.querySelectorAll('.cert-list li')].filter((e) => e.checkVisibility()).length }));
  if (plain.button || plain.items !== 9) failed.push(`without script: ${JSON.stringify(plain)}`);
  await page.close();
}
// Mock-ups carry page figures, not invented tickets; project cards sit level; the phone rail stays slim.
{
  const page = await open({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
  const got = await page.evaluate(() => {
    const grid = document.querySelector('.proj-grid').getBoundingClientRect();
    const cards = [...document.querySelectorAll('.pcard')].map((c) => c.getBoundingClientRect());
    return { ids: (document.body.textContent.match(/GD-\d{4}/g) || []).length,
      huds: [...document.querySelectorAll('.car-hud,.fps-hud')].map((e) => e.textContent.trim()),
      row: cards.slice(0, 3).map((c) => `${Math.round(c.top)}/${Math.round(c.height)}`), last: Math.round(grid.width - cards[3].width) };
  });
  for (const width of [961, 1200]) {
    await page.setViewportSize({ width, height: 900 });
    const over = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    if (over > 0) failed.push(`${width}px: page overflows by ${over}px`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  const spare = await page.$eval('.proj-grid>.pcard:last-child', (c) => {
    const link = c.querySelector('.pc-link').getBoundingClientRect();
    return Math.round(c.getBoundingClientRect().bottom - link.bottom);
  });
  if (spare > 60) failed.push(`${spare}px of empty card under the last project's link`);
  if (got.ids) failed.push(`${got.ids} invented ticket IDs on the page`);
  if (!got.huds.every((t) => /\d+%/.test(t))) failed.push(`mock-up captions without a figure: ${got.huds.join(' | ')}`);
  if (new Set(got.row).size !== 1) failed.push(`first three project cards are not level: ${got.row.join(' ')}`);
  if (got.last > 4) failed.push(`last project card stops ${got.last}px short of the grid`);
  await page.close();
  const phone = await open({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
  const rail = await phone.$eval('#rail', (e) => e.getBoundingClientRect().width);
  if (rail > 24) failed.push(`phone rail is ${rail}px wide, limit 24px`);
  await phone.close();
}
// Type scale: text uses the named steps only, and capitals are kept for section eyebrows.
for (const [width, height] of [[390, 844], [1440, 900]]) {
  const page = await open({ viewport: { width, height }, reducedMotion: 'reduce' });
  const type = await page.evaluate(() => {
    const sizes = new Set(), caps = new Set();
    for (const e of document.querySelectorAll('body *')) {
      if (e.closest('svg,script,style') || ![...e.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue;
      const s = getComputedStyle(e);
      sizes.add(s.fontSize);
      if (s.textTransform === 'uppercase' && !e.closest('.zone-tag,.dv-kicker,#contact .final')) caps.add(e.className || e.tagName);
    }
    return { sizes: sizes.size, caps: [...caps] };
  });
  if (type.sizes > 11) failed.push(`${width}px: ${type.sizes} text sizes, limit 11`);
  if (type.caps.length) failed.push(`${width}px: capitals outside section eyebrows: ${type.caps.join(', ')}`);
  await page.close();
}
// Hero rules: name stays high, stats stay smaller than it, desktop headline fits two lines, phones see the stats.
// Limits are the positions PR23 shipped: nothing above the buttons may sit lower.
for (const [width, height, nameMax, targetMax, ctaMax] of [[320, 700, 104, 153, 595], [360, 740, 104, 153, 492], [390, 844, 104, 153, 492], [430, 932, 104, 153, 492], [768, 1024, 148, 173, 475], [961, 700, 148, 173, 408], [1024, 768, 148, 173, 413], [1280, 720, 151, 177, 441], [1440, 900, 171, 201, 469], [1920, 1080, 171, 201, 469]]) {
  const page = await open({ viewport: { width, height }, reducedMotion: 'reduce' });
  await page.waitForTimeout(200);
  const hero = await page.evaluate(() => {
    const box = (s) => document.querySelector(s).getBoundingClientRect();
    const size = (s) => parseFloat(getComputedStyle(document.querySelector(s)).fontSize);
    const h1 = document.querySelector('#hero h1');
    return { name: box('.hero-name').bottom, target: box('.hero-target').bottom, hero: box('#hero').height, stats: box('.hi-scores').bottom, cta: box('.hero-cta').bottom,
      lines: Math.round(h1.getBoundingClientRect().height / parseFloat(getComputedStyle(h1).lineHeight)),
      number: size('.hs-num'), nameSize: size('.hero-name') };
  });
  const label = `hero ${width}x${height}`;
  if (hero.target > targetMax + 1) failed.push(`${label}: target role ends at ${Math.round(hero.target)}px, limit ${targetMax}px`);
  if (hero.cta > ctaMax + 1) failed.push(`${label}: buttons end at ${Math.round(hero.cta)}px, limit ${ctaMax}px`);
  if (width >= 961 && hero.hero > height + 1) failed.push(`${label}: hero is ${Math.round(hero.hero)}px, taller than the screen`);
  if (hero.name > nameMax + 1) failed.push(`${label}: name ends at ${Math.round(hero.name)}px, limit ${nameMax}px`);
  if (hero.number >= hero.nameSize) failed.push(`${label}: stat figure ${hero.number}px is not smaller than the name ${hero.nameSize}px`);
  if (width >= 961 && hero.lines > 2) failed.push(`${label}: headline runs to ${hero.lines} lines`);
  if (width >= 390 && hero.stats > height) failed.push(`${label}: stats end at ${Math.round(hero.stats)}px, below the screen`);
  if (hero.cta > height) failed.push(`${label}: buttons end at ${Math.round(hero.cta)}px, below the screen`);
  await page.close();
}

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
// Section menu: replaces the header links at 960px and narrower.
for (const [width, height] of [[320, 700], [390, 844], [844, 390], [960, 800]]) {
  const page = await open({ viewport: { width, height }, reducedMotion: 'reduce' });
  const fail = (m) => failed.push(`${width}x${height} menu: ${m}`);
  const button = page.locator('.menu-btn');
  if (!(await button.isVisible())) { fail('button missing'); await page.close(); continue; }
  const clash = await page.$$eval('.bar .logo, .bar .contacts a, .menu-btn', (els) => {
    const r = els.map((e) => e.getBoundingClientRect());
    return r.some((a, i) => a.right > innerWidth || r.some((b, j) => j > i && a.right > b.left + 0.5 && b.right > a.left + 0.5));
  });
  if (clash) fail('header items overlap or leave the screen');
  const links = page.locator('#sectionMenu a');
  const count = await links.count();
  if (count !== 7) fail(`${count} links, expected 7`);
  if (await links.first().isVisible()) fail('open on load');
  for (let i = 0; i < count; i++) {
    await button.click();
    const box = await page.locator('#sectionMenu').boundingBox();
    if (box.x < 0 || box.x + box.width > width || box.y + box.height > height) fail('list leaves the screen');
    const href = await links.nth(i).getAttribute('href');
    await links.nth(i).click();
    await page.waitForTimeout(100);
    if (await links.first().isVisible()) fail(`${href}: stayed open`);
    const top = await page.evaluate((h) => document.querySelector(`${h} h2`).getBoundingClientRect().top, href);
    const bar = (await page.locator('header.bar').boundingBox()).height;
    if (top < bar || top > height) fail(`${href}: heading at ${Math.round(top)}px`);
    const current = await page.$$eval('#sectionMenu [aria-current]', (els) => els.map((e) => e.getAttribute('href')));
    if (current.join() !== href) fail(`${href}: marker on "${current.join()}"`);
  }
  await button.click();
  await page.keyboard.press('Escape');
  if (await links.first().isVisible()) fail('Escape did not close');
  if (!(await button.evaluate((e) => e === document.activeElement))) fail('Escape lost focus');
  await button.click();
  await page.mouse.click(width / 2, height - 5);
  if (await links.first().isVisible()) fail('outside tap did not close');
  await page.close();
}
{
  const page = await open({ viewport: { width: 390, height: 844 } });
  const button = page.locator('.menu-btn');
  await button.click();
  if ((await button.getAttribute('aria-expanded')) !== 'true') failed.push('menu: aria-expanded not true when open');
  await page.setViewportSize({ width: 1200, height: 800 });
  await page.waitForTimeout(100);
  if ((await button.getAttribute('aria-expanded')) !== 'false') failed.push('menu: still expanded after widening past 960px');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(250);
  if (await page.locator('#sectionMenu a').first().isVisible()) failed.push('menu: reopens after narrowing again');
  await page.close();
}
{
  const page = await open({ viewport: { width: 1200, height: 800 } });
  if (await page.locator('.menu-btn').isVisible()) failed.push('1200px menu: button shown beside desktop links');
  await page.close();
}
// Scrolling only writes: no layout reads, and root variables change only when the zone does.
for (const [width, height] of [[390, 844], [1440, 900]]) {
  const page = await open({ viewport: { width, height } });
  await page.waitForTimeout(800);
  const got = await page.evaluate(async () => {
    let reads = 0, vars = 0, zones = 0, last = document.getElementById('guideLabel').textContent;
    const count = (proto, name) => {
      const d = Object.getOwnPropertyDescriptor(proto, name);
      Object.defineProperty(proto, name, d.get ? { ...d, get() { reads++; return d.get.call(this); } } : { ...d, value(...a) { reads++; return d.value.apply(this, a); } });
    };
    count(Element.prototype, 'getBoundingClientRect');
    for (const n of ['offsetTop', 'offsetLeft', 'offsetWidth', 'offsetHeight']) count(HTMLElement.prototype, n);
    count(Element.prototype, 'scrollHeight');
    const set = CSSStyleDeclaration.prototype.setProperty;
    CSSStyleDeclaration.prototype.setProperty = function (n, ...a) { if (n === '--accent' || n === '--zone-tint') vars++; return set.call(this, n, ...a); };
    const frame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    // settle first: sections that reveal or load on the way down may resize and be measured again
    for (let y = 0; y < document.documentElement.scrollHeight; y += 300) { scrollTo({ top: y, behavior: 'instant' }); await frame(); }
    scrollTo({ top: 0, behavior: 'instant' }); await new Promise((r) => setTimeout(r, 500));
    const total = document.documentElement.scrollHeight;
    reads = vars = 0; last = document.getElementById('guideLabel').textContent;
    let frames = 0;
    for (let y = 0; y < total; y += 100) {
      scrollTo({ top: y, behavior: 'instant' }); await frame(); frames++;
      const now = document.getElementById('guideLabel').textContent; if (now !== last) { zones++; last = now; }
    }
    return { reads, vars, zones, frames };
  });
  if (got.reads || got.zones < 5 || got.vars > got.zones * 2) failed.push(`${width}px scroll handler: ${JSON.stringify(got)}`);
  await page.close();
}
// Nav indicator follows aria-current; the menu icon turns into a cross. Transform and opacity only.
for (const reducedMotion of ['no-preference', 'reduce']) {
  const motion = (page) => page.$$eval('.nav-ind, .menu-ind, .menu-btn path', (els) => els.map((e) => {
    const s = getComputedStyle(e);
    return { props: s.transitionProperty, secs: Math.max(...s.transitionDuration.split(',').map(parseFloat)) };
  }));
  for (const width of [961, 1440]) {
    const page = await open({ viewport: { width, height: 800 }, reducedMotion });
    const fail = (m) => failed.push(`${width}px nav ${reducedMotion}: ${m}`);
    if (!(await page.$('.nav-ind'))) { fail('no indicator'); await page.close(); continue; }
    const read = () => page.evaluate(() => {
      const ind = document.querySelector('.nav-ind'), now = [...document.querySelectorAll('.bar nav a[aria-current]')];
      const a = now[0]?.getBoundingClientRect(), i = ind.getBoundingClientRect();
      return { current: now.map((e) => e.getAttribute('href')).join(), shown: +getComputedStyle(ind).opacity, off: a ? Math.max(Math.abs(a.left - i.left), Math.abs(a.right - i.right)) : 0 };
    });
    await page.waitForTimeout(400);
    let got = await read();
    if (got.current || got.shown) fail(`at the top: ${JSON.stringify(got)}`);
    for (const href of await page.$$eval('.bar nav a', (a) => a.map((e) => e.getAttribute('href')))) {
      await page.click(`.bar nav a[href="${href}"]`);
      await page.waitForTimeout(1200);
      got = await read();
      if (got.current !== href || got.shown !== 1 || got.off > 1) fail(`${href}: ${JSON.stringify(got)}`);
    }
    await page.close();
  }
  const page = await open({ viewport: { width: 390, height: 844 }, reducedMotion });
  const fail = (m) => failed.push(`390px nav ${reducedMotion}: ${m}`);
  if (!(await page.$('.menu-ind'))) { fail('no menu indicator'); await page.close(); continue; }
  const icon = () => page.$$eval('.menu-btn path', (p) => p.map((e) => `${getComputedStyle(e).transform === 'none' ? 'flat' : 'turned'} ${getComputedStyle(e).opacity}`).join('|'));
  await page.click('.menu-btn');
  await page.click('#sectionMenu a[href="#skills"]');
  await page.waitForTimeout(1200);
  if ((await icon()) !== 'flat 1|flat 1|flat 1') fail(`shut icon: ${await icon()}`);
  await page.click('.menu-btn');
  await page.waitForTimeout(400);
  if ((await icon()) !== 'turned 1|flat 0|turned 1') fail(`open icon: ${await icon()}`);
  const off = await page.evaluate(() => {
    const a = document.querySelector('#sectionMenu a[aria-current]').getBoundingClientRect(), i = document.querySelector('.menu-ind').getBoundingClientRect();
    return Math.max(Math.abs(a.top - i.top), Math.abs(a.bottom - i.bottom));
  });
  if (off > 1) fail(`menu indicator ${off}px off the current link`);
  for (const m of await motion(page)) {
    if (reducedMotion === 'reduce' ? m.secs > 0.001 && m.props !== 'none' : !m.props.split(', ').every((p) => p === 'transform' || p === 'opacity')) fail(`transition ${m.props} ${m.secs}s`);
  }
  await page.close();
}
// Buttons shrink to 0.97 while held (fade instead under reduced motion); focus rings stay on screen.
for (const reducedMotion of ['no-preference', 'reduce']) {
  const page = await open({ viewport: { width: 390, height: 844 }, reducedMotion });
  for (const selector of ['#hero .btn-solid', '#hero .btn-line', '.menu-btn']) {
    const box = await page.locator(selector).boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.waitForTimeout(120);
    const got = await page.locator(selector).evaluate((e) => {
      const s = getComputedStyle(e);
      return `${s.transform === 'none' ? 1 : new DOMMatrix(s.transform).a.toFixed(2)} ${s.opacity}`;
    });
    await page.mouse.move(0, 400);
    await page.mouse.up();
    const want = reducedMotion === 'reduce' ? '1 0.8' : '0.97 1';
    if (got !== want) failed.push(`press ${selector} (${reducedMotion}): scale and opacity "${got}", wanted "${want}"`);
  }
  await page.close();
}
{
  const page = await open({ viewport: { width: 1200, height: 800 }, reducedMotion: 'reduce' });
  await page.goto(url + '#/studios/arrise');
  await page.locator('#dvBack').waitFor();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Shift+Tab');
  const ring = await page.locator('#dvBack').evaluate((e) =>
    e === document.activeElement ? parseFloat(getComputedStyle(e).outlineOffset) : 'not focused');
  if (!(ring < 0)) failed.push(`focus ring on the back bar falls off screen (offset ${ring})`);
  await page.goto(url);
  await page.locator('a.tcard').first().focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  const arrow = await page.locator('a.tcard .go').first().evaluate((e) => getComputedStyle(e).opacity);
  if (arrow !== '1') failed.push(`card arrow hidden for keyboard focus (opacity ${arrow})`);
  await page.close();
}
// Looping animations run only where they can be seen, and start again on return.
for (const [width, height] of [[390, 844], [1440, 900]]) {
  const page = await open({ viewport: { width, height }, reducedMotion: 'no-preference' });
  const loops = () => page.evaluate(() => document.getAnimations()
    .filter((a) => a.playState === 'running' && a.effect.getComputedTiming().iterations === Infinity)
    .map((a) => {
      const box = (a.effect.target.closest('#guide,.press,.car-race,.fps-view,.console') ?? a.effect.target).getBoundingClientRect();
      const hidden = a.effect.target.closest('#guide g[opacity="0"]');
      return { name: a.animationName, seen: !hidden && box.bottom > 0 && box.top < innerHeight };
    }));
  const visit = async (selector) => {
    await page.locator(selector).evaluate((e) => e.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.waitForTimeout(500);
    return loops();
  };
  const check = (label, got) => {
    const unseen = got.filter((a) => !a.seen).map((a) => a.name);
    if (unseen.length) failed.push(`${width}px ${label}: ${unseen.length} animations running out of sight (${[...new Set(unseen)].join(', ')})`);
  };
  for (const selector of ['#carRace', '#fpsView', '#contact']) await visit(selector);
  check('hero', await visit('#hero .press'));
  const race = await visit('#carRace');
  check('at the race', race);
  if (!race.some((a) => a.name === 'laneRush')) failed.push(`${width}px: race does not resume`);
  const fps = await visit('#fpsView');
  check('at the shooter', fps);
  if (!fps.some((a) => a.name === 'fpsAim')) failed.push(`${width}px: shooter does not resume`);
  await page.close();
}
// A larger browser default font wraps: no sideways scroll, and the name stays whole below the header.
for (const [width, size] of [[320, 20], [320, 24], [320, 32], [390, 24], [390, 32]]) {
  const page = await open({ viewport: { width, height: 720 }, reducedMotion: 'reduce' });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Page.enable');
  await cdp.send('Page.setFontSizes', { fontSizes: { standard: size, fixed: Math.round(13 * size / 16) } });
  await page.waitForTimeout(300);
  const got = await page.evaluate(() => {
    const name = document.querySelector('.hero-name');
    const range = document.createRange();
    const split = name.textContent.split(' ').some((word) => {
      range.setStart(name.firstChild, name.textContent.indexOf(word));
      range.setEnd(name.firstChild, name.textContent.indexOf(word) + word.length);
      return range.getClientRects().length > 1;
    });
    return { overflow: document.documentElement.scrollWidth - innerWidth, split,
      covered: name.getBoundingClientRect().top < document.querySelector('header.bar').getBoundingClientRect().bottom };
  });
  const label = `${width}px with ${size}px text`;
  if (got.overflow > 0) failed.push(`${label}: page overflows by ${got.overflow}px`);
  if (got.split) failed.push(`${label}: a word of the name is split`);
  if (got.covered) failed.push(`${label}: header covers the name`);
  await page.close();
}
await browser.close();

const summary = [`Accessibility: ${failed.length ? 'FAIL' : 'PASS'}`,
  ...failed.slice(0, 20).map((f) => `- ${f}`),
  ...(failed.length > 20 ? [`- ...and ${failed.length - 20} more`] : [])].join('\n');
console.log(summary);
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n\n');
process.exitCode = failed.length ? 1 : 0;
