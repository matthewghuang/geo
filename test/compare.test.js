'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ offline: true, viewport: { width: 1280, height: 1000 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(pathToFileURL(path.resolve(__dirname, '../dist/index.html')).href);
    const addBike = async (name, geometry) => {
      await page.getByRole('button', { name: '+ New bike' }).click();
      await page.getByRole('button', { name: 'Enter measurements' }).click();
      await page.getByLabel('Bike name / frame size').fill(name);
      for (const [key, value] of Object.entries({
        stackMm: 560, reachMm: 385, wheelbaseMm: 1000, chainstayMm: 410, bbDropMm: 70,
        ...geometry,
      })) await page.locator(`[name="${key}"]`).fill(String(value));
      await page.getByRole('button', { name: 'Add chart bike' }).click();
      await page.getByRole('button', { name: 'Add chart bike' }).waitFor({ state: 'hidden' });
    };
    await addBike('Current bike', {
      saddleDiagonalMm: 700, saddleAngleDeg: 76, barStackMm: 620, barReachMm: 475,
      seatTubeAngleDeg: 74, seatTubeLengthMm: 520, headTubeAngleDeg: 73,
    });
    await addBike('New bike', {
      stackMm: 572, reachMm: 377,
      saddleDiagonalMm: 705, saddleAngleDeg: 76, barStackMm: 632, barReachMm: 467,
      seatTubeAngleDeg: 73.5, seatTubeLengthMm: 510, headTubeAngleDeg: 72.5,
      bbDropMm: 72, chainstayMm: 415,
    });
    const frameName = 'Frame only with a long model name / size 54';
    await addBike(frameName, { stackMm: 560.02 });
    await page.getByRole('button', { name: '+ New bike' }).click();
    await page.getByRole('button', { name: '+ Compare' }).click();
    const reference = page.getByLabel('Reference', { exact: true });
    await reference.selectOption({ label: 'Current bike' });
    const current = page.getByRole('article', { name: 'Current bike', exact: true });
    const candidate = page.getByRole('article', { name: 'New bike', exact: true });
    const frame = page.getByRole('article', { name: frameName, exact: true });
    assert.equal(await current.getByText('Reference', { exact: true }).isVisible(), true);
    for (const text of [
      'BB → saddle distance: 5.0 mm longer',
      'Saddle setback: 1.2 mm farther back',
      'Frame stack: 12.0 mm higher',
      'Frame reach: 8.0 mm shorter',
      'Handlebar stack: 12.0 mm higher',
      'Handlebar reach: 8.0 mm closer',
    ]) assert.equal(await candidate.getByText(text, { exact: true }).isVisible(), true, text);
    assert.equal(await frame.getByText('Frame stack: Same as reference', { exact: true }).isVisible(), true,
      'sub-display differences must not produce 0.0 mm higher/lower');
    assert.equal(await frame.getByText('Handlebar stack: Not measured', { exact: true }).isVisible(), true);
    assert.equal(await candidate.getByText('Saddle eSTA', { exact: true }).isVisible(), false,
      'secondary measurements start collapsed');
    const expand = candidate.getByText('All measurements', { exact: true });
    await expand.focus();
    await expand.press('Enter');
    const frameMeasurements = candidate.getByRole('region', { name: 'Frame measurements' });
    assert.equal(await frameMeasurements.getByText('572.0 mm', { exact: true }).isVisible(), true);
    assert.equal(await frameMeasurements.getByText('+12.0 mm', { exact: true }).isVisible(), true);
    for (const [label, value, delta] of [
      ['Seat-tube angle (STA)', '73.5°', '−0.5°'],
      ['Seat-tube length', '510.0 mm', '−10.0 mm'],
      ['BB drop', '72.0 mm', '+2.0 mm'],
      ['Chainstay length', '415.0 mm', '+5.0 mm'],
      ['Head-tube angle', '72.5°', '−0.5°'],
      ['Frame reach', '377.0 mm', '−8.0 mm'],
      ['Frame stack', '572.0 mm', '+12.0 mm'],
    ]) {
      const measurement = frameMeasurements.locator('.cmp-measurement').filter({
        has: page.getByText(label, { exact: true }),
      });
      assert.equal(await measurement.getByText(value, { exact: true }).isVisible(), true, label);
      assert.equal(await measurement.getByText(delta, { exact: true }).isVisible(), true, label);
    }
    await frameMeasurements.scrollIntoViewIfNeeded();
    await page.screenshot({ path: '/tmp/geo-compare-frame-measurements.png', fullPage: true });
    assert.equal(await candidate.getByText('Saddle eSTA', { exact: true }).isVisible(), false,
      'saddle measurements stay collapsed when All measurements opens');
    const saddleToggle = candidate.locator('summary').filter({ hasText: /^Saddle$/ });
    await saddleToggle.focus();
    await saddleToggle.press('Enter');
    const saddleMeasurements = candidate.getByRole('region', { name: 'Saddle measurements' });
    assert.equal(await saddleMeasurements.getByText('76.0°', { exact: true }).isVisible(), true);
    assert.equal(await saddleMeasurements.getByText('+0.0°', { exact: true }).isVisible(), true);
    assert.equal(await saddleMeasurements.getByText('BB → saddle-tip distance', { exact: true }).isVisible(), true);
    assert.equal(await saddleMeasurements.getByText('Not measured', { exact: true }).count(), 4,
      'missing saddle-tip values and differences stay unavailable');
    await saddleToggle.press('Space');
    assert.equal(await candidate.getByText('Saddle eSTA', { exact: true }).isVisible(), false);
    assert.equal(await frameMeasurements.getByText('73.5°', { exact: true }).isVisible(), true,
      'collapsing saddle measurements keeps frame measurements visible');
    await frame.getByText('All measurements', { exact: true }).click();
    const missingFrame = frame.getByRole('region', { name: 'Frame measurements' });
    for (const label of ['Seat-tube angle (STA)', 'Seat-tube length', 'Head-tube angle']) {
      const measurement = missingFrame.locator('.cmp-measurement').filter({
        has: page.getByText(label, { exact: true }),
      });
      assert.equal(await measurement.getByText('Not measured', { exact: true }).count(), 2, label);
    }
    await expand.press('Space');
    assert.equal(await candidate.getByText('Saddle eSTA', { exact: true }).isVisible(), false);
    await page.screenshot({ path: '/tmp/geo-compare-cards.png', fullPage: true });
    assert.equal(await page.locator('#sidebar').evaluate(node => node.scrollWidth <= node.clientWidth), true,
      'comparison cards must fit the sidebar without horizontal scrolling');
    await reference.selectOption({ label: frameName });
    assert.equal(await candidate.getByText('Handlebar stack: Not measured on reference', { exact: true }).isVisible(), true);
    await reference.selectOption({ label: 'New bike' });
    for (const text of [
      'BB → saddle distance: 5.0 mm shorter',
      'Saddle setback: 1.2 mm farther forward',
      'Frame stack: 12.0 mm lower',
      'Frame reach: 8.0 mm longer',
      'Handlebar reach: 8.0 mm farther forward',
    ]) assert.equal(await current.getByText(text, { exact: true }).isVisible(), true, text);
    // Live bike fit adjustments in comparison cards update deltas, canvas model, and support Reset.
    await reference.selectOption({ label: 'Current bike' });
    await candidate.getByText('Adjust fit', { exact: true }).click();
    assert.equal(await candidate.getByRole('button', { name: 'Use stem', exact: true }).isVisible(), true);
    await candidate.getByRole('button', { name: 'Use stem', exact: true }).click();
    assert.equal(await candidate.getByText('Handlebar stack: Not measured', { exact: true }).isVisible(), true);
    await candidate.getByLabel('Headset top (mm)', { exact: true }).fill('10');
    await candidate.getByLabel('Spacers (mm)', { exact: true }).fill('15');
    await candidate.getByLabel('Stem stack (mm)', { exact: true }).fill('40');
    await candidate.getByLabel('Stem length (mm)', { exact: true }).fill('110');
    assert.match(await candidate.getByRole('alert').textContent(), /stem angle/i);
    await candidate.getByLabel('Stem angle (°)', { exact: true }).fill('-17');
    assert.equal((await candidate.getByRole('alert', { includeHidden: true }).textContent()).trim(), '');
    // With 572/377 frame, 72.5 deg HTA, 10+15+20=45 mm steerer, 110 mm -17 deg stem:
    // alpha = 90 - 72.5 - 17 = 0.5 deg; stack ~= 615.9 mm (4.1 lower than 620), reach ~= 473.5 mm (1.5 closer than 475).
    assert.equal(await candidate.getByText('Handlebar stack: 4.1 mm lower', { exact: true }).isVisible(), true);
    assert.equal(await candidate.getByText('Handlebar reach: 1.5 mm closer', { exact: true }).isVisible(), true);
    const liveBar = await page.evaluate(() => {
      const bike = window.__estaCompare.bikes.find(b => b.name === 'New bike');
      return { stack: bike?.values?.barStackMm, reach: bike?.values?.barReachMm };
    });
    assert.ok(Math.abs(liveBar.stack - 615.9) < 0.2, `expected live stack ~615.9, got ${liveBar.stack}`);
    assert.ok(Math.abs(liveBar.reach - 473.5) < 0.2, `expected live reach ~473.5, got ${liveBar.reach}`);
    assert.equal(await page.locator('#sidebar').evaluate(node => node.scrollWidth <= node.clientWidth), true,
      'expanded Adjust fit controls must fit sidebar without horizontal scrolling');
    await candidate.getByRole('button', { name: 'Reset', exact: true }).click();
    assert.equal(await candidate.getByText('Handlebar stack: 12.0 mm higher', { exact: true }).isVisible(), true);
    assert.equal(await candidate.getByText('Handlebar reach: 8.0 mm closer', { exact: true }).isVisible(), true);
    await candidate.getByText('Adjust fit', { exact: true }).click();

    await reference.selectOption({ label: 'New bike' });
    await page.getByRole('checkbox', { name: 'New bike · chart', exact: true }).click();
    assert.equal(await candidate.count(), 0, 'excluding the reference removes its card');
    assert.equal(await reference.locator('option:checked').innerText(), 'Current bike',
      'excluding the reference selects a remaining included bike');
    assert.equal(await frame.getByText('Frame stack: Same as reference', { exact: true }).isVisible(), true);
    // Use real photo loading and measurement import, then inspect composited pixels.
    await page.getByRole('button', { name: '+ New bike' }).click();
    await page.getByRole('button', { name: 'Demo', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#outE').textContent.trim() !== '—');
    const [measurements] = await Promise.all([
      page.waitForEvent('download'), page.getByRole('button', { name: 'JSON', exact: true }).click(),
    ]);
    const scene = fs.readFileSync(await measurements.path());
    for (const [name, color] of [['red', '#ff0000'], ['blue', '#0000ff']]) {
      await page.getByRole('button', { name: '+ New bike' }).click();
      const image = await page.evaluate(color => {
        const canvas = document.createElement('canvas');
        canvas.width = 1200;
        canvas.height = 800;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        return canvas.toDataURL().split(',')[1];
      }, color);
      await page.locator('#fileInput').setInputFiles({
        name: `${name}.png`, mimeType: 'image/png', buffer: Buffer.from(image, 'base64'),
      });
      await page.getByRole('tab', { selected: true }).filter({ hasText: name }).waitFor();
      await page.locator('#importInput').setInputFiles({
        name: 'measurements.json', mimeType: 'application/json', buffer: scene,
      });
      await page.waitForFunction(() => document.querySelector('#outE').textContent.trim() !== '—');
    }
    await page.getByRole('button', { name: '+ Compare' }).click();
    await page.getByRole('checkbox', { name: 'demo', exact: true }).uncheck();
    await page.getByRole('switch', { name: 'Photo overlay', exact: true }).click();
    await page.waitForFunction(() => window.__estaCompare.photos.ready === 2);
    const photoPixel = () => page.locator('#canvas').evaluate(canvas => {
      const { origin, commonPxPerMm } = window.__estaCompare;
      const dpr = window.devicePixelRatio || 1;
      return Array.from(canvas.getContext('2d').getImageData(
        Math.round((origin.x + 100 * commonPxPerMm) * dpr),
        Math.round((origin.y - 200 * commonPxPerMm) * dpr), 1, 1,
      ).data);
    });
    await reference.selectOption({ label: 'red' });
    await page.waitForFunction(() => {
      const compare = window.__estaCompare;
      return compare.bikes.find(bike => bike.id === compare.refId)?.name === 'red';
    });
    let pixel = await photoPixel();
    assert.ok(pixel[0] > pixel[2], `red reference must be the top photo: ${pixel}`);
    await reference.selectOption({ label: 'blue' });
    await page.waitForFunction(() => {
      const compare = window.__estaCompare;
      return compare.bikes.find(bike => bike.id === compare.refId)?.name === 'blue';
    });
    pixel = await photoPixel();
    assert.ok(pixel[2] > pixel[0], `switching reference must put blue on top: ${pixel}`);
    await reference.selectOption({ label: 'Current bike' });
    await page.waitForFunction(() => {
      const compare = window.__estaCompare;
      return compare.bikes.find(bike => bike.id === compare.refId)?.name === 'Current bike';
    });
    pixel = await photoPixel();
    assert.ok(pixel[2] > pixel[0], 'chart references keep photo tab order');
    await page.screenshot({ path: '/tmp/geo-compare-photo-reference.png', fullPage: true });
    assert.deepEqual(errors, []);
    console.log('Comparison cards passed: directional differences, precision, missing values, keyboard expansion, reference changes and sidebar fit.');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
