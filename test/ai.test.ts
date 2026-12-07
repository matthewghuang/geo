import assert from 'node:assert/strict';
import {
  AI_PROVIDERS,
  createDefaultProfiles,
  normalizeBaseUrl,
  redactSecret,
  type AiProviderId,
} from '../src/ai/providers';
import {
  listAiModels,
  runAiPrompt,
  supportsImageInput,
  testAiConnection,
} from '../src/ai/client';
import {
  buildChartExtractionPrompt,
  extractChartFromImage,
  parseChartExtractionResponse,
} from '../src/ai/extract';
import {
  AI_STORAGE_KEY,
  loadAiSettings,
  saveAiSettings,
} from '../src/persistence/ai';

let tests = 0;
async function test(name: string, run: () => void | Promise<void>) {
  await run();
  tests++;
  console.log('PASS ' + name);
}

function makeMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem(key: string) {
      return map.has(key) ? map.get(key)! : null;
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
    removeItem(key: string) {
      map.delete(key);
    },
    raw: map,
  };
}

async function main() {
  await test('Provider specs define OpenCode Zen, OpenCode Go, OpenAI, Gemini, and Claude defaults', () => {
    const ids: AiProviderId[] = ['opencode-zen', 'opencode-go', 'openai', 'gemini', 'claude'];
    for (const id of ids) {
      assert.ok(AI_PROVIDERS[id].label.length > 0);
      assert.ok(AI_PROVIDERS[id].defaultBaseUrl.startsWith('https://'));
      assert.ok(AI_PROVIDERS[id].defaultModel.length > 0);
    }
    assert.equal(AI_PROVIDERS['opencode-zen'].defaultBaseUrl, 'https://opencode.ai/zen/v1');
    assert.equal(AI_PROVIDERS['opencode-go'].defaultBaseUrl, 'https://opencode.ai/zen/go/v1');
    assert.equal(normalizeBaseUrl('https://api.openai.com/v1///', AI_PROVIDERS.openai.defaultBaseUrl), 'https://api.openai.com/v1');
    assert.throws(() => normalizeBaseUrl('ftp://bad.example.com', 'https://api.openai.com/v1'), /http:\/\/ or https:\/\//);
    assert.throws(() => normalizeBaseUrl('https://user:pass@api.openai.com/v1', 'https://api.openai.com/v1'), /credentials/i);
  });

  await test('Secret redaction masks user keys and token prefixes', () => {
    const key = 'sk-secret-value-123456';
    const text = `Upstream rejected key ${key} and sk-ant-api03-abcdef123456`;
    const cleaned = redactSecret(text, key);
    assert.ok(!cleaned.includes(key));
    assert.ok(!cleaned.includes('sk-ant-api03-abcdef123456'));
    assert.ok(cleaned.includes('[REDACTED]'));
  });

  await test('OpenAI client sends bearer token, image_url payload, and parses response', async () => {
    let seenUrl = '';
    let seenInit: RequestInit | undefined;
    const mockFetch: typeof fetch = async (input, init) => {
      seenUrl = String(input);
      seenInit = init;
      return new Response(
        JSON.stringify({ choices: [{ message: { content: '{"stackMm":523}' } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };
    const res = await runAiPrompt(
      'openai',
      { apiKey: 'sk-test-1234', model: 'gpt-4.1', baseUrl: 'https://api.openai.com/v1/' },
      { prompt: 'Extract', imageDataUrl: 'data:image/png;base64,AAAA' },
      { fetchImpl: mockFetch },
    );
    assert.equal(seenUrl, 'https://api.openai.com/v1/chat/completions');
    const headers = seenInit?.headers as Record<string, string>;
    assert.equal(headers.Authorization, 'Bearer sk-test-1234');
    const body = JSON.parse(String(seenInit?.body));
    assert.equal(body.model, 'gpt-4.1');
    assert.equal(body.messages[0].content[1].type, 'image_url');
    assert.equal(body.messages[0].content[1].image_url.url, 'data:image/png;base64,AAAA');
    assert.equal(res.text, '{"stackMm":523}');
  });

  await test('Claude client sends direct-browser CORS header and base64 image block', async () => {
    let seenUrl = '';
    let seenInit: RequestInit | undefined;
    const mockFetch: typeof fetch = async (input, init) => {
      seenUrl = String(input);
      seenInit = init;
      return new Response(
        JSON.stringify({ content: [{ type: 'text', text: 'OK' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };
    const res = await runAiPrompt(
      'claude',
      { apiKey: 'sk-ant-test-9999', model: 'claude-sonnet-4-6', baseUrl: '' },
      { prompt: 'Extract', imageDataUrl: 'data:image/jpeg;base64,/9j/4AAQ' },
      { fetchImpl: mockFetch },
    );
    assert.equal(seenUrl, 'https://api.anthropic.com/v1/messages');
    const headers = seenInit?.headers as Record<string, string>;
    assert.equal(headers['x-api-key'], 'sk-ant-test-9999');
    assert.equal(headers['anthropic-version'], '2023-06-01');
    assert.equal(headers['anthropic-dangerous-direct-browser-access'], 'true');
    const body = JSON.parse(String(seenInit?.body));
    assert.equal(body.messages[0].content[0].type, 'image');
    assert.equal(body.messages[0].content[0].source.media_type, 'image/jpeg');
    assert.equal(body.messages[0].content[0].source.data, '/9j/4AAQ');
    assert.equal(res.text, 'OK');
  });

  await test('Gemini client sends x-goog-api-key header (not URL query key) and inlineData', async () => {
    let seenUrl = '';
    let seenInit: RequestInit | undefined;
    const mockFetch: typeof fetch = async (input, init) => {
      seenUrl = String(input);
      seenInit = init;
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    };
    const res = await runAiPrompt(
      'gemini',
      { apiKey: 'AIzaSyFakeKeyValue123456', model: 'gemini-2.5-flash', baseUrl: '' },
      { prompt: 'Extract', imageDataUrl: 'data:image/webp;base64,UklGRg==' },
      { fetchImpl: mockFetch },
    );
    assert.equal(seenUrl, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent');
    assert.ok(!seenUrl.includes('AIza'));
    const headers = seenInit?.headers as Record<string, string>;
    assert.equal(headers['x-goog-api-key'], 'AIzaSyFakeKeyValue123456');
    const body = JSON.parse(String(seenInit?.body));
    assert.equal(body.contents[0].parts[1].inlineData.mimeType, 'image/webp');
    assert.equal(res.text, 'OK');
  });

  await test('OpenCode Zen and OpenCode Go route models to their wire endpoints', async () => {
    const seen: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = [];
    const mockFetch: typeof fetch = async (input, init) => {
      seen.push({
        url: String(input),
        headers: init?.headers as Record<string, string>,
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
      });
      const url = String(input);
      if (url.endsWith('/messages')) {
        return new Response(JSON.stringify({ content: [{ type: 'text', text: 'OK' }] }), { status: 200 });
      }
      if (url.includes(':generateContent')) {
        return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: 'OK' }] } }] }), { status: 200 });
      }
      if (url.endsWith('/responses')) {
        return new Response(JSON.stringify({ output_text: 'OK' }), { status: 200 });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), { status: 200 });
    };

    await testAiConnection('opencode-zen', { apiKey: 'oc_zen_1', model: 'gpt-4.1', baseUrl: '' }, { fetchImpl: mockFetch });
    await testAiConnection('opencode-zen', { apiKey: 'oc_zen_1', model: 'gpt-5', baseUrl: '' }, { fetchImpl: mockFetch });
    await testAiConnection('opencode-zen', { apiKey: 'oc_zen_1', model: 'claude-sonnet-4-6', baseUrl: '' }, { fetchImpl: mockFetch });
    await testAiConnection('opencode-zen', { apiKey: 'oc_zen_1', model: 'gemini-2.5-flash', baseUrl: '' }, { fetchImpl: mockFetch });
    await testAiConnection('opencode-go', { apiKey: 'oc_go_1', model: 'kimi-k2.5', baseUrl: '' }, { fetchImpl: mockFetch });
    await testAiConnection('opencode-go', { apiKey: 'oc_go_1', model: 'glm-5.3-flash', baseUrl: '' }, { fetchImpl: mockFetch });
    await testAiConnection('opencode-go', { apiKey: 'oc_go_1', model: 'qwen3.8-max', baseUrl: '' }, { fetchImpl: mockFetch });
    await testAiConnection('opencode-go', { apiKey: 'oc_go_1', model: 'minimax-m3', baseUrl: '' }, { fetchImpl: mockFetch });

    assert.deepEqual(
      seen.map((item) => item.url),
      [
        'https://opencode.ai/zen/v1/chat/completions',
        'https://opencode.ai/zen/v1/responses',
        'https://opencode.ai/zen/v1/messages',
        'https://opencode.ai/zen/v1/models/gemini-2.5-flash:generateContent',
        'https://opencode.ai/zen/go/v1/chat/completions',
        'https://opencode.ai/zen/go/v1/chat/completions',
        'https://opencode.ai/zen/go/v1/messages',
        'https://opencode.ai/zen/go/v1/messages',
      ],
    );
    assert.equal(seen[0].headers.Authorization, 'Bearer oc_zen_1');
    assert.equal(seen[4].headers.Authorization, 'Bearer oc_go_1');
    assert.equal(seen[1].body.model, 'gpt-5');
  });

  await test('Client errors map HTTP status, timeout, and network/CORS without leaking secrets', async () => {
    const secret = 'sk-leak-check-secret-987654';
    await assert.rejects(
      () => testAiConnection('openai', { apiKey: '', model: 'gpt-4.1', baseUrl: '' }),
      /Enter an API key/,
    );
    await assert.rejects(
      () => testAiConnection(
        'openai',
        { apiKey: secret, model: 'gpt-4.1', baseUrl: '' },
        {
          fetchImpl: async () => new Response(
            JSON.stringify({ error: { message: `Invalid API key ${secret}` } }),
            { status: 401 },
          ),
        },
      ),
      (err: Error) => {
        assert.match(err.message, /Authentication failed \(HTTP 401\)/);
        assert.ok(!err.message.includes(secret));
        return true;
      },
    );
    await assert.rejects(
      () => testAiConnection(
        'opencode-go',
        { apiKey: secret, model: 'kimi-k2.5', baseUrl: '' },
        { fetchImpl: async () => { throw new TypeError('Failed to fetch'); } },
      ),
      /CORS/i,
    );
    await assert.rejects(
      () => testAiConnection(
        'claude',
        { apiKey: secret, model: 'claude-sonnet-4-6', baseUrl: '' },
        {
          timeoutMs: 10,
          fetchImpl: (_input, init) => new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => {
              const err = new Error('Aborted');
              err.name = 'AbortError';
              reject(err);
            });
          }),
        },
      ),
      /timed out/i,
    );
  });

  await test('Persistence keeps API keys memory-only by default, persists on opt-in, and migrates legacy opencode', () => {
    const storage = makeMemoryStorage();
    const profiles = createDefaultProfiles();
    profiles.openai.apiKey = 'sk-ephemeral-only';
    profiles['opencode-zen'].apiKey = 'oc-zen-key';
    profiles['opencode-go'].apiKey = 'oc-go-key';

    saveAiSettings({ activeProvider: 'openai', persistKeys: false, profiles }, storage);
    const rawDefault = JSON.parse(storage.getItem(AI_STORAGE_KEY)!);
    assert.equal(rawDefault.persistKeys, false);
    assert.equal(rawDefault.profiles.openai.apiKey, '');
    assert.equal(rawDefault.profiles['opencode-go'].apiKey, '');

    saveAiSettings({ activeProvider: 'opencode-go', persistKeys: true, profiles }, storage);
    const loadedPersisted = loadAiSettings(storage);
    assert.equal(loadedPersisted.activeProvider, 'opencode-go');
    assert.equal(loadedPersisted.persistKeys, true);
    assert.equal(loadedPersisted.profiles['opencode-zen'].apiKey, 'oc-zen-key');
    assert.equal(loadedPersisted.profiles['opencode-go'].apiKey, 'oc-go-key');

    // Legacy single "opencode" profile pointing to /zen/go migrates to "opencode-go".
    storage.setItem(AI_STORAGE_KEY, JSON.stringify({
      v: 1,
      activeProvider: 'opencode',
      persistKeys: true,
      profiles: {
        opencode: {
          apiKey: 'oc-legacy-go',
          model: 'glm-5',
          baseUrl: 'https://opencode.ai/zen/go/v1',
        },
      },
    }));
    const migrated = loadAiSettings(storage);
    assert.equal(migrated.activeProvider, 'opencode-go');
    assert.equal(migrated.profiles['opencode-go'].apiKey, 'oc-legacy-go');
    assert.equal(migrated.profiles['opencode-go'].model, 'glm-5');
  });

  await test('Chart extraction prompt includes schema fields and optional frame size hint', () => {
    const withSize = buildChartExtractionPrompt('54');
    assert.match(withSize.systemPrompt, /strict JSON/i);
    assert.match(withSize.prompt, /frame size "54"/);
    assert.match(withSize.prompt, /"stackMm"/);
    assert.match(withSize.prompt, /"bbDropMm"/);

    const withoutSize = buildChartExtractionPrompt('   ');
    assert.match(withoutSize.prompt, /multiple frame sizes/i);
  });

  await test('Chart extraction parser handles direct JSON, fenced JSON, flat objects, and rejects invalid outputs', () => {
    const fenced = [
      'Here are the measurements I found:',
      '```json',
      JSON.stringify({
        frameSize: 'M',
        geometry: {
          stackMm: 545,
          reachMm: '386',
          wheelbaseMm: 992,
          chainstayMm: 410,
          bbDropMm: 70,
          seatTubeAngleDeg: 73.5,
          headTubeAngleDeg: 72.8,
          effectiveTopTubeMm: 548,
          saddleDiagonalMm: null,
        },
        warnings: ['Converted cm to mm.'],
      }),
      '```',
    ].join('\n');

    const parsed = parseChartExtractionResponse(fenced);
    assert.equal(parsed.frameSize, 'M');
    assert.equal(parsed.geometry.stackMm, 545);
    assert.equal(parsed.geometry.reachMm, 386);
    assert.equal(parsed.geometry.bbDropMm, 70);
    assert.equal(parsed.geometry.saddleDiagonalMm, null);
    assert.equal(parsed.geometry.barStackMm, null);
    assert.equal(parsed.extractedCount, 8);
    assert.deepEqual(parsed.warnings, ['Converted cm to mm.']);

    const flat = parseChartExtractionResponse(JSON.stringify({
      stackMm: 523,
      reachMm: 381,
    }));
    assert.equal(flat.frameSize, null);
    assert.equal(flat.geometry.stackMm, 523);
    assert.equal(flat.geometry.reachMm, 381);
    assert.equal(flat.extractedCount, 2);

    assert.throws(() => parseChartExtractionResponse('not json at all'), /valid JSON/i);
    assert.throws(() => parseChartExtractionResponse('[]'), /JSON object/i);
    assert.throws(() => parseChartExtractionResponse(JSON.stringify({ geometry: {} })), /No geometry measurements/i);
    assert.throws(
      () => parseChartExtractionResponse(JSON.stringify({ geometry: { stackMm: 'tall' } })),
      /Invalid numeric value for stackMm/i,
    );
  });

  await test('extractChartFromImage validates image data URL and extracts measurements via runAiPrompt', async () => {
    let called = false;
    const profiles = createDefaultProfiles();
    profiles.openai.apiKey = 'sk-extract-test';

    await assert.rejects(
      extractChartFromImage(
        'openai',
        profiles.openai,
        { imageDataUrl: 'https://example.com/chart.png' },
        {
          fetchImpl: async () => {
            called = true;
            return new Response('{}');
          },
        },
      ),
      /Unsupported image data URL/i,
    );
    assert.equal(called, false, 'invalid data URL must fail before network request');

    let capturedBody: Record<string, unknown> | null = null;
    const result = await extractChartFromImage(
      'openai',
      profiles.openai,
      {
        imageDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
        frameSize: '56',
      },
      {
        fetchImpl: async (_input, init) => {
          capturedBody = JSON.parse(String(init?.body ?? '{}'));
          return new Response(
            JSON.stringify({
              choices: [{
                message: {
                  content: JSON.stringify({
                    frameSize: '56',
                    geometry: {
                      stackMm: 565,
                      reachMm: 395,
                      wheelbaseMm: 998,
                      chainstayMm: 410,
                      bbDropMm: 72,
                    },
                    warnings: ['Check BB drop sign.'],
                  }),
                },
              }],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        },
      },
    );

    assert.equal(result.provider, 'openai');
    assert.equal(result.frameSize, '56');
    assert.equal(result.extractedCount, 5);
    assert.equal(result.geometry.stackMm, 565);
    assert.deepEqual(result.warnings, ['Check BB drop sign.']);
    assert.ok(capturedBody);
    const messages = (capturedBody as { messages: Array<{ role: string; content: unknown }> }).messages;
    assert.equal(messages[0].role, 'system');
    assert.equal(messages[1].role, 'user');
    assert.ok(Array.isArray(messages[1].content));
  });

  await test('listAiModels fetches and filters image-capable models across OpenAI, Claude, Gemini, and OpenCode', async () => {
    const profiles = createDefaultProfiles();
    profiles.openai.apiKey = 'sk-models-openai';
    profiles.claude.apiKey = 'sk-ant-models-claude';
    profiles.gemini.apiKey = 'AIzaSyModelsGeminiKey12345';
    profiles['opencode-zen'].apiKey = 'oc_models_zen';

    // OpenAI: keeps vision chat models, excludes whisper/tts/embedding/dall-e/realtime.
    const openaiRes = await listAiModels('openai', profiles.openai, {
      fetchImpl: async (input, init) => {
        assert.equal(String(input), 'https://api.openai.com/v1/models');
        assert.equal(init?.method, 'GET');
        assert.equal((init?.headers as Record<string, string>).Authorization, 'Bearer sk-models-openai');
        return new Response(JSON.stringify({
          data: [
            { id: 'gpt-4.1' },
            { id: 'gpt-4o-mini' },
            { id: 'gpt-4o-realtime-preview' },
            { id: 'whisper-1' },
            { id: 'text-embedding-3-large' },
            { id: 'dall-e-3' },
            { id: 'tts-1' },
          ],
        }), { status: 200 });
      },
    });
    assert.equal(openaiRes.filtered, true);
    assert.equal(openaiRes.totalCount, 7);
    assert.deepEqual(openaiRes.models.map((m) => m.id), ['gpt-4.1', 'gpt-4o-mini']);

    // Claude: sends required Anthropic headers and formats display_name.
    const claudeRes = await listAiModels('claude', profiles.claude, {
      fetchImpl: async (input, init) => {
        assert.equal(String(input), 'https://api.anthropic.com/v1/models');
        const headers = init?.headers as Record<string, string>;
        assert.equal(headers['x-api-key'], 'sk-ant-models-claude');
        assert.equal(headers['anthropic-dangerous-direct-browser-access'], 'true');
        return new Response(JSON.stringify({
          data: [
            { id: 'claude-sonnet-4-6', display_name: 'Claude Sonnet 4.6' },
            { id: 'claude-2.1', display_name: 'Claude 2.1' },
          ],
        }), { status: 200 });
      },
    });
    assert.equal(claudeRes.filtered, true);
    assert.deepEqual(claudeRes.models, [
      { id: 'claude-sonnet-4-6', label: 'claude-sonnet-4-6 (Claude Sonnet 4.6)' },
    ]);

    // Gemini: strips models/ prefix, requires generateContent, excludes embedding/imagen.
    const geminiRes = await listAiModels('gemini', profiles.gemini, {
      fetchImpl: async (input, init) => {
        assert.equal(String(input), 'https://generativelanguage.googleapis.com/v1beta/models');
        const headers = init?.headers as Record<string, string>;
        assert.equal(headers['x-goog-api-key'], 'AIzaSyModelsGeminiKey12345');
        return new Response(JSON.stringify({
          models: [
            { name: 'models/gemini-2.5-flash', displayName: 'Gemini 2.5 Flash', supportedGenerationMethods: ['generateContent'] },
            { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
            { name: 'models/imagen-3.0-generate-002', supportedGenerationMethods: ['generateContent'] },
          ],
        }), { status: 200 });
      },
    });
    assert.equal(geminiRes.filtered, true);
    assert.deepEqual(geminiRes.models.map((m) => m.id), ['gemini-2.5-flash']);

    // OpenCode: prefers explicit input_modalities when present, falls back to all if none match.
    const zenRes = await listAiModels('opencode-zen', profiles['opencode-zen'], {
      fetchImpl: async () => new Response(JSON.stringify({
        data: [
          { id: 'custom-vision', input_modalities: ['text', 'image'] },
          { id: 'gpt-4o-text-only', input_modalities: ['text'] },
          { id: 'kimi-k2.5' },
        ],
      }), { status: 200 }),
    });
    assert.equal(zenRes.filtered, true);
    assert.deepEqual(zenRes.models.map((m) => m.id), ['custom-vision', 'kimi-k2.5']);

    const fallbackRes = await listAiModels('opencode-zen', profiles['opencode-zen'], {
      fetchImpl: async () => new Response(JSON.stringify({
        data: [{ id: 'my-private-proxy-model' }],
      }), { status: 200 }),
    });
    assert.equal(fallbackRes.filtered, false);
    assert.deepEqual(fallbackRes.models.map((m) => m.id), ['my-private-proxy-model']);

    assert.equal(supportsImageInput('openai', 'gpt-4o'), true);
    assert.equal(supportsImageInput('openai', 'whisper-1'), false);
  });

  console.log(`${tests} AI tests passed`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
