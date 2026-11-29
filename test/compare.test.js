'use strict';
const assert = require('node:assert/strict');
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
    });
    await addBike('New bike', {
      stackMm: 572, reachMm: 377,
      saddleDiagonalMm: 705, saddleAngleDeg: 76, barStackMm: 632, barReachMm: 467,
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
    assert.equal(await candidate.getByText('Effective seat-tube angle', { exact: true }).isVisible(), false,
      'secondary measurements start collapsed');
    const expand = candidate.getByText('All measurements', { exact: true });
    await expand.focus();
    await expand.press('Enter');
    const frameMeasurements = candidate.getByRole('region', { name: 'Frame measurements' });
    assert.equal(await frameMeasurements.getByText('572.0 mm', { exact: true }).isVisible(), true);
    assert.equal(await frameMeasurements.getByText('+12.0 mm', { exact: true }).isVisible(), true);
    const saddleMeasurements = candidate.getByRole('region', { name: 'Saddle measurements' });
    assert.equal(await saddleMeasurements.getByText('76.0°', { exact: true }).isVisible(), true);
    assert.equal(await saddleMeasurements.getByText('+0.0°', { exact: true }).isVisible(), true);
    assert.equal(await saddleMeasurements.getByText('BB → saddle-tip distance', { exact: true }).isVisible(), true);
    assert.equal(await saddleMeasurements.getByText('Not measured', { exact: true }).count(), 4,
      'missing saddle-tip values and differences stay unavailable');
    await expand.press('Space');
    assert.equal(await candidate.getByText('Effective seat-tube angle', { exact: true }).isVisible(), false);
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
    await page.getByRole('checkbox', { name: 'New bike · chart', exact: true }).click();
    assert.equal(await candidate.count(), 0, 'excluding the reference removes its card');
    assert.equal(await reference.locator('option:checked').innerText(), 'Current bike',
      'excluding the reference selects a remaining included bike');
    assert.equal(await frame.getByText('Frame stack: Same as reference', { exact: true }).isVisible(), true);
    assert.deepEqual(errors, []);
    console.log('Comparison cards passed: directional differences, precision, missing values, keyboard expansion, reference changes and sidebar fit.');
  } finally {
    await browser.close();
  }
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
