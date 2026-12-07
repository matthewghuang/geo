'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require('playwright');

const entry = path.resolve(__dirname, '../dist/index.html');
if (!fs.existsSync(entry)) throw new Error('Build missing: run npm run build before AI settings test.');

(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    const requests = [];
    let allow401ConsoleError = false;
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() !== 'error') return;
      if (allow401ConsoleError && message.text().includes('status of 401')) return;
      errors.push(message.text());
    });
    await page.route('https://**/*', async (route) => {
      const req = route.request();
      requests.push({ url: req.url(), method: req.method(), headers: req.headers(), body: req.postData() });
      const url = req.url();
      const headers = req.headers();
      if (url === 'https://api.openai.com/v1/models') {
        if (headers.authorization === 'Bearer sk-fail-key') {
          await route.fulfill({
            status: 401,
            contentType: 'application/json',
            body: JSON.stringify({ error: { message: 'Bad key: sk-fail-key' } }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            data: [
              { id: 'gpt-4.1' },
              { id: 'gpt-4o' },
              { id: 'whisper-1' },
              { id: 'text-embedding-3-small' },
            ],
          }),
        });
        return;
      }
      if (url.startsWith('https://api.openai.com/v1/chat/completions')) {
        if (headers.authorization === 'Bearer sk-fail-key') {
          await route.fulfill({
            status: 401,
            contentType: 'application/json',
            body: JSON.stringify({ error: { message: 'Incorrect API key provided: sk-fail-key' } }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ choices: [{ message: { content: 'OK' } }] }),
        });
        return;
      }
      if (url.startsWith('https://api.anthropic.com/v1/messages')) {
        assert.equal(headers['anthropic-dangerous-direct-browser-access'], 'true');
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ content: [{ type: 'text', text: 'OK' }] }),
        });
        return;
      }
      if (url.startsWith('https://generativelanguage.googleapis.com/v1beta/models/')) {
        assert.ok(headers['x-goog-api-key']);
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }),
        });
        return;
      }
      if (url.startsWith('https://opencode.ai/zen/go/v1/')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ choices: [{ message: { content: 'OK' } }] }),
        });
        return;
      }
      if (url.startsWith('https://opencode.ai/zen/v1/')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ choices: [{ message: { content: 'OK' } }] }),
        });
        return;
      }
      await route.abort();
    });

    await page.goto(pathToFileURL(entry).href, { waitUntil: 'load' });
    await page.getByRole('button', { name: 'Enter measurements', exact: true }).click();
    assert.equal(requests.length, 0, 'opening app and chart form must make zero network requests');

    await page.getByText('AI provider & API keys', { exact: true }).click();
    const provider = page.getByLabel('Provider', { exact: true });
    const apiKeyInput = () => page.locator('#aiApiKey');
    const modelInput = page.getByLabel('Model', { exact: true });
    const endpointInput = page.getByLabel('Endpoint URL', { exact: true });
    const status = page.locator('#aiTestStatus');
    const testBtn = page.getByRole('button', { name: 'Test connection', exact: true });

    // Default provider is OpenCode Zen and key input is masked.
    assert.equal(await provider.inputValue(), 'opencode-zen');
    assert.equal(await endpointInput.inputValue(), 'https://opencode.ai/zen/v1');
    assert.equal(await apiKeyInput().getAttribute('type'), 'password');
    await page.getByRole('button', { name: 'Show', exact: true }).click();
    assert.equal(await apiKeyInput().getAttribute('type'), 'text');
    await page.getByRole('button', { name: 'Hide', exact: true }).click();
    assert.equal(await apiKeyInput().getAttribute('type'), 'password');

    // Fill OpenCode Zen and verify Enter inside AI input does not submit chartForm.
    await apiKeyInput().fill('oc_zen_secret_1234');
    await apiKeyInput().press('Enter');
    assert.equal(await page.locator('#chartForm').isVisible(), true);
    assert.equal((await page.locator('#chartError').textContent()).trim(), '');
    await testBtn.click();
    await page.waitForFunction(() => document.querySelector('#aiTestStatus').textContent.includes('Connected to OpenCode Zen'));

    // Switch to OpenCode Go and verify its default endpoint, model, and independent key.
    await provider.selectOption('opencode-go');
    assert.equal(await endpointInput.inputValue(), 'https://opencode.ai/zen/go/v1');
    assert.equal(await modelInput.inputValue(), 'kimi-k2.5');
    assert.equal(await apiKeyInput().inputValue(), '');
    await apiKeyInput().fill('oc_go_secret_5678');
    await testBtn.click();
    await page.waitForFunction(() => document.querySelector('#aiTestStatus').textContent.includes('Connected to OpenCode Go'));

    // Switch to OpenAI, test failure redacts secret, then test success.
    await provider.selectOption('openai');
    await apiKeyInput().fill('sk-fail-key');
    allow401ConsoleError = true;
    await testBtn.click();
    await page.waitForFunction(() => document.querySelector('#aiTestStatus').textContent.includes('Authentication failed'));
    allow401ConsoleError = false;
    const failText = await status.textContent();
    assert.ok(!failText.includes('sk-fail-key'), 'error message must never leak API key');

    await apiKeyInput().fill('sk-good-openai-1234');
    await testBtn.click();
    await page.waitForFunction(() => document.querySelector('#aiTestStatus').textContent.includes('Connected to OpenAI'));

    // Fetch vision models from OpenAI, verify non-vision models are excluded, and select one.
    await page.getByRole('button', { name: 'Fetch models', exact: true }).click();
    await page.waitForFunction(() => document.querySelector('#aiModelsStatus').textContent.includes('Loaded 2 vision models from OpenAI'));
    const modelSelect = page.getByLabel('Fetched vision models', { exact: true });
    const fetchedOptionValues = await modelSelect.locator('option').evaluateAll((els) => els.map((el) => el.value).filter(Boolean));
    assert.deepEqual(fetchedOptionValues, ['gpt-4.1', 'gpt-4o']);
    await modelSelect.selectOption('gpt-4o');
    assert.equal(await modelInput.inputValue(), 'gpt-4o');

    // Switch to Gemini and Claude and test both.
    await provider.selectOption('gemini');
    await apiKeyInput().fill('AIzaSyTestGeminiKey123456');
    await testBtn.click();
    await page.waitForFunction(() => document.querySelector('#aiTestStatus').textContent.includes('Connected to Gemini'));

    await provider.selectOption('claude');
    await apiKeyInput().fill('sk-ant-test-claude-1234');
    await testBtn.click();
    await page.waitForFunction(() => document.querySelector('#aiTestStatus').textContent.includes('Connected to Claude'));

    // Switching back preserves each provider's in-memory key.
    await provider.selectOption('opencode-zen');
    assert.equal(await apiKeyInput().inputValue(), 'oc_zen_secret_1234');
    await provider.selectOption('opencode-go');
    assert.equal(await apiKeyInput().inputValue(), 'oc_go_secret_5678');
    await provider.selectOption('openai');
    assert.equal(await apiKeyInput().inputValue(), 'sk-good-openai-1234');

    // Memory-only by default: reload wipes API keys while keeping non-secret settings.
    const storedBeforeReload = await page.evaluate(() => JSON.parse(localStorage.getItem('esta.ai.v1')));
    assert.equal(storedBeforeReload.persistKeys, false);
    assert.equal(storedBeforeReload.profiles.openai.apiKey, '');
    await page.reload();
    await page.getByRole('button', { name: 'Enter measurements', exact: true }).click();
    await page.getByText('AI provider & API keys', { exact: true }).click();
    assert.equal(await apiKeyInput().inputValue(), '');

    // Opt-in persistence saves keys across reload, and Clear keys wipes them.
    await page.getByLabel('Remember API keys in this browser', { exact: true }).click();
    await apiKeyInput().fill('sk-persisted-openai-9999');
    await page.reload();
    await page.getByRole('button', { name: 'Enter measurements', exact: true }).click();
    await page.getByText('AI provider & API keys', { exact: true }).click();
    assert.equal(await apiKeyInput().inputValue(), 'sk-persisted-openai-9999');

    // Save a bike and confirm JSON export contains no API key.
    await page.getByLabel('Bike name / frame size', { exact: true }).fill('AI Key Test Bike');
    for (const [name, value] of Object.entries({
      stackMm: '560', reachMm: '385', wheelbaseMm: '1000',
      chainstayMm: '410', bbDropMm: '70',
    })) {
      await page.locator(`[name="${name}"]`).fill(value);
    }
    await page.getByRole('button', { name: 'Add chart bike', exact: true }).click();
    await page.getByRole('button', { name: 'Edit geometry', exact: true }).waitFor();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'JSON', exact: true }).click(),
    ]);
    const exported = await fsp.readFile(await download.path(), 'utf8');
    assert.ok(!exported.includes('sk-persisted-openai-9999'));
    assert.ok(!exported.includes('esta.ai'));

    // Clear keys removes all persisted and in-memory keys.
    await page.getByRole('button', { name: 'Edit geometry', exact: true }).click();
    await page.getByText('AI provider & API keys', { exact: true }).click();
    await page.getByRole('button', { name: 'Clear keys', exact: true }).click();
    assert.equal(await apiKeyInput().inputValue(), '');
    const storedAfterClear = await page.evaluate(() => JSON.parse(localStorage.getItem('esta.ai.v1')));
    assert.equal(storedAfterClear.profiles.openai.apiKey, '');

    assert.deepEqual(errors, []);
    console.log('PASS AI settings: OpenCode, OpenAI, Gemini, and Claude keys, masking, persistence, connection tests, and export isolation');
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
