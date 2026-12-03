import assert from 'node:assert/strict';
import {
  AI_PROVIDERS,
  createDefaultProfiles,
  normalizeBaseUrl,
  redactSecret,
  type AiProviderId,
} from '../src/ai/providers';
import { runAiPrompt, testAiConnection } from '../src/ai/client';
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

  console.log(`${tests} AI tests passed`);
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
