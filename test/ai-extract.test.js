'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const entry = path.resolve(__dirname, '../dist/index.html');
if (!fs.existsSync(entry)) {
  throw new Error('Build missing: run npm run build before AI extract test.');
}

// 1x1 transparent PNG
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
);

const EXTRACTED_GEOMETRY = {
  stackMm: 545,
  reachMm: 386,
  wheelbaseMm: 992,
  chainstayMm: 410,
  bbDropMm: 70,
  seatTubeAngleDeg: 73.5,
  seatTubeLengthMm: 490,
  headTubeAngleDeg: 72.8,
  headTubeLengthMm: 138,
  effectiveTopTubeMm: 548,
  saddleDiagonalMm: null,
  saddleAngleDeg: null,
  barStackMm: null,
  barReachMm: null,
};

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    const requests = [];
    let allow401ConsoleError = false;
    let mode = 'success';
    let releasePending = null;

    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      if (allow401ConsoleError && message.text().includes('status of 401')) return;
      errors.push(message.text());
    });

    await page.route('https://**/*', async (route) => {
      const req = route.request();
      const bodyText = req.postData() || '';
      requests.push({
        url: req.url(),
        method: req.method(),
        headers: req.headers(),
        body: bodyText,
      });

      if (mode === 'hold') {
        await new Promise((resolve) => {
          releasePending = resolve;
        });
        await route.abort('aborted').catch(() => {});
        return;
      }

      if (mode === 'unauthorized') {
        await route.fulfill({
          status: 401,
          contentType: 'application/json',
          body: JSON.stringify({
            error: { message: 'Invalid key: sk-secret-extract-fail' },
          }),
        });
        return;
      }

      if (mode === 'bad-json') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            choices: [{ message: { content: 'Sorry, I cannot read this chart.' } }],
          }),
        });
        return;
      }

      const payload = JSON.parse(bodyText);
      const userMsg = payload.messages.find((m) => m.role === 'user');
      assert.ok(Array.isArray(userMsg.content), 'request must include multimodal content');
      const textPart = userMsg.content.find((p) => p.type === 'text');
      const imagePart = userMsg.content.find((p) => p.type === 'image_url');
      assert.match(textPart.text, /frame size "54"/);
      assert.ok(imagePart.image_url.url.startsWith('data:image/png;base64,'));

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          choices: [{
            message: {
              content: '```json\n' + JSON.stringify({
                frameSize: '54',
                geometry: EXTRACTED_GEOMETRY,
                warnings: ['Head-tube angle inferred from table header.'],
              }) + '\n```',
            },
          }],
        }),
      });
    });

    await page.goto(pathToFileURL(entry).href, { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Enter measurements', exact: true }).click();
    assert.equal(requests.length, 0);

    // Configure OpenAI provider and API key.
    await page.getByText('AI provider & API keys', { exact: true }).click();
    await page.getByLabel('Provider', { exact: true }).selectOption('openai');
    await page.locator('#aiApiKey').fill('sk-extract-valid-9999');

    // Open Import from chart image (AI).
    await page.getByText('Import from chart image (AI)', { exact: true }).click();
    const fileInput = page.getByLabel('Geometry chart image', { exact: true });
    const frameSizeInput = page.getByLabel('Frame size (optional)', { exact: true });
    const extractBtn = page.getByRole('button', { name: 'Extract measurements', exact: true });
    const status = page.locator('#aiExtractStatus');

    assert.equal(await extractBtn.isDisabled(), true, 'Extract button disabled before image upload');

    // Reject non-image file.
    await fileInput.setInputFiles({
      name: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('not an image'),
    });
    await page.waitForFunction(() =>
      document.querySelector('#aiExtractStatus').textContent.includes('Select an image file'),
    );
    assert.equal(await extractBtn.isDisabled(), true);

    // Upload valid PNG chart image.
    await fileInput.setInputFiles({
      name: 'endurance-chart.png',
      mimeType: 'image/png',
      buffer: TINY_PNG,
    });
    await page.getByRole('img', { name: 'Selected geometry chart', exact: true }).waitFor();
    assert.equal(await extractBtn.isDisabled(), false);

    // Enter inside frame size input must not submit chartForm.
    await frameSizeInput.fill('54');
    await frameSizeInput.press('Enter');
    assert.equal(await page.locator('#chartForm').isVisible(), true);
    assert.equal((await page.locator('#chartError').textContent()).trim(), '');

    // Clear bike name so extraction auto-fills "Size 54".
    const nameInput = page.getByRole('textbox', { name: 'Bike name / frame size', exact: true });
    await nameInput.fill('');

    // Run extraction and verify fields, warnings, and bike name.
    await extractBtn.click();
    await page.waitForFunction(() =>
      document.querySelector('#aiExtractStatus').textContent.includes('Extracted 10 measurements via OpenAI'),
    );
    assert.equal(await nameInput.inputValue(), 'Size 54');
    for (const [key, value] of Object.entries(EXTRACTED_GEOMETRY)) {
      assert.equal(
        await page.locator(`[name="${key}"]`).inputValue(),
        value == null ? '' : String(value),
        `field ${key} should match extracted value`,
      );
    }
    assert.match(
      await page.locator('.ai-extract-warnings').textContent(),
      /Head-tube angle inferred/,
    );

    // Extraction must not auto-save; user reviews and saves.
    assert.equal(await page.locator('#chartForm').isVisible(), true);
    await page.getByRole('button', { name: 'Add chart bike', exact: true }).click();
    await page.getByRole('button', { name: 'Edit geometry', exact: true }).waitFor();

    // Reopen edit form, test error redaction and draft preservation.
    await page.getByRole('button', { name: 'Edit geometry', exact: true }).click();
    await page.getByText('AI provider & API keys', { exact: true }).click();
    await page.locator('#aiApiKey').fill('sk-secret-extract-fail');
    await page.getByText('Import from chart image (AI)', { exact: true }).click();
    await fileInput.setInputFiles({
      name: 'chart-2.png',
      mimeType: 'image/png',
      buffer: TINY_PNG,
    });
    await page.getByRole('img', { name: 'Selected geometry chart', exact: true }).waitFor();

    mode = 'unauthorized';
    allow401ConsoleError = true;
    await extractBtn.click();
    await page.waitForFunction(() =>
      document.querySelector('#aiExtractStatus').textContent.includes('Authentication failed'),
    );
    allow401ConsoleError = false;
    const errText = await status.textContent();
    assert.equal(errText.includes('sk-secret-extract-fail'), false, 'secret must be redacted');
    assert.equal(await page.locator('[name="stackMm"]').inputValue(), '545', 'draft preserved on HTTP error');

    // Invalid JSON response preserves draft.
    mode = 'bad-json';
    await extractBtn.click();
    await page.waitForFunction(() =>
      document.querySelector('#aiExtractStatus').textContent.includes('valid JSON'),
    );
    assert.equal(await page.locator('[name="stackMm"]').inputValue(), '545', 'draft preserved on invalid JSON');

    // Cancel in-flight extraction.
    mode = 'hold';
    await extractBtn.click();
    const cancelBtn = page.locator('#btnCancelAiExtract');
    await cancelBtn.waitFor();
    await cancelBtn.click();
    if (releasePending) releasePending();
    await page.waitForFunction(() =>
      document.querySelector('#aiExtractStatus').textContent.includes('Extraction cancelled.'),
    );
    assert.equal(await page.locator('[name="stackMm"]').inputValue(), '545', 'draft preserved on cancel');

    // Clipboard paste: plain text paste does not open or alter chart import; image paste opens details and extracts.
    await page.getByText('Import from chart image (AI)', { exact: true }).click();
    assert.equal(await page.locator('.ai-import').evaluate((el) => el.open), false);
    const textPastePrevented = await page.evaluate(() => {
      const dt = new DataTransfer();
      dt.setData('text/plain', 'Endurance 54');
      const evt = new ClipboardEvent('paste', { clipboardData: dt, cancelable: true, bubbles: true });
      window.dispatchEvent(evt);
      return evt.defaultPrevented;
    });
    assert.equal(textPastePrevented, false, 'plain text paste must not be intercepted');
    assert.equal(await page.locator('.ai-import').evaluate((el) => el.open), false);

    const pngBytes = Array.from(TINY_PNG);
    const imgPastePrevented = await page.evaluate((bytes) => {
      const dt = new DataTransfer();
      const file = new File([new Uint8Array(bytes)], '', { type: 'image/png' });
      dt.items.add(file);
      const evt = new ClipboardEvent('paste', { clipboardData: dt, cancelable: true, bubbles: true });
      window.dispatchEvent(evt);
      return evt.defaultPrevented;
    }, pngBytes);
    assert.equal(imgPastePrevented, true, 'image paste should be handled');
    assert.equal(await page.locator('.ai-import').evaluate((el) => el.open), true, 'image paste opens AI import panel');
    await page.getByRole('img', { name: 'Selected geometry chart', exact: true }).waitFor();
    assert.match(await page.locator('.ai-chart-preview-meta').textContent(), /pasted-chart\.png/);
    await frameSizeInput.fill('54');
    mode = 'success';
    await extractBtn.click();
    await page.waitForFunction(() =>
      document.querySelector('#aiExtractStatus').textContent.includes('Extracted 10 measurements via OpenAI'),
    );

    assert.deepEqual(errors, []);
    console.log('PASS AI chart extract: upload, clipboard paste, preview, extraction, warnings, redaction, draft preservation, and cancel');
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
