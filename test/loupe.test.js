'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    for (const deviceScaleFactor of [1, 2]) {
      const context = await browser.newContext({
        viewport: { width: 1400, height: 1000 }, deviceScaleFactor,
      });
      try {
        const page = await context.newPage();
        await page.goto(pathToFileURL(path.resolve(__dirname, '../dist/index.html')).href);
        await page.locator('#btnDemo').click();
        const canvas = page.locator('canvas').first();
        const rect = await canvas.boundingBox();
        assert.ok(rect);
        const point = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
        const placeBB = async (p) => {
          await page.mouse.click(p.x, p.y);
          await page.getByRole('menuitemcheckbox', { name: 'Crank spindle' }).click();
        };
        const pixel = async (dx, dy) => page.evaluate(({ dx, dy }) => {
          const c = document.querySelector('canvas');
          const dpr = window.devicePixelRatio;
          return Array.from(c.getContext('2d').getImageData(
            Math.round((c.clientWidth - 70 + dx) * dpr),
            Math.round((70 + dy) * dpr), 1, 1,
          ).data).slice(0, 3);
        }, { dx, dy });
        const isBB = (rgb) => rgb[0] > 180 && rgb[1] < 70 && rgb[2] < 70;
        const hoverNear = async (p) => {
          await page.mouse.move(p.x - 6, p.y + 4);
        };

        await placeBB(point);
        await hoverNear(point);
        assert.ok(isBB(await pixel(24, -16)), 'existing BB appears at its 4× offset');

        const replacement = { x: point.x + 10, y: point.y + 8 };
        await placeBB(replacement);
        await hoverNear(point);
        assert.ok(!isBB(await pixel(24, -16)), 'replacing BB removes its old loupe marker');
        await hoverNear(replacement);
        assert.ok(isBB(await pixel(24, -16)), 'replacement BB appears in the loupe');

        await page.mouse.move(replacement.x, replacement.y);
        await page.mouse.wheel(0, -200);
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        await hoverNear(replacement);
        assert.ok(isBB(await pixel(24, -16)), 'loupe marker stays aligned after cursor-anchored zoom');
        console.log(`PASS loupe points, replacement and zoom at ${deviceScaleFactor}× DPR`);
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
