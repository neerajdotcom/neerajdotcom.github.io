// Screenshot regression for the hero and the projects section.
// Baselines are rendered on the GitHub runner; fonts differ between machines.
import { test, expect } from 'playwright/test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const site = pathToFileURL(resolve('index.html')).href;
const viewports = { desktop: { width: 1440, height: 900 }, mobile: { width: 390, height: 844 } };

async function open(page) {
  // The hero shows years computed from today's date, so freeze the date.
  await page.clock.setFixedTime(new Date('2026-01-15T12:00:00Z'));
  await page.goto(site);
  // Fail clearly if web fonts did not load, instead of reporting a pixel diff.
  const missing = await page.evaluate(async () => {
    await document.fonts.ready;
    const loaded = [...document.fonts].filter((f) => f.status === 'loaded').map((f) => f.family);
    return ['Chakra Petch', 'IBM Plex Mono', 'IBM Plex Sans']
      .filter((name) => !loaded.some((family) => family.includes(name)));
  });
  expect(missing, 'web fonts not loaded').toEqual([]);
}

for (const [name, viewport] of Object.entries(viewports)) {
  test.describe(name, () => {
    test.use({ viewport, contextOptions: { reducedMotion: 'reduce' } });

    test('hero', async ({ page }) => {
      await open(page);
      await expect(page).toHaveScreenshot(`hero-${name}.png`, { animations: 'disabled' });
    });

    test('projects', async ({ page }) => {
      await open(page);
      const projects = page.locator('#projects');
      await projects.scrollIntoViewIfNeeded();
      await projects.locator('img').evaluateAll((imgs) => Promise.all(imgs.map((i) => i.decode())));
      // Show only this section: a height change above it would shift it by a subpixel
      // and re-render the text. This also removes the fixed overlays that cover it.
      await page.addStyleTag({
        content: 'section:not(#projects){display:none !important}#rail,#tint,.bar{visibility:hidden !important}',
      });
      await expect(projects).toHaveScreenshot(`projects-${name}.png`, { animations: 'disabled' });
    });
  });
}
