import assert from 'node:assert/strict';
import { test } from 'node:test';
import { aiStatus, generateText } from '../src/services/aiProvider.js';

test('AI provider uses mocked Gemini and falls back to Groq on quota responses', async (t) => {
  process.env.AI_PROVIDER = 'gemini';
  process.env.GEMINI_API_KEY = 'test-gemini-key';
  process.env.GROQ_API_KEY = 'test-groq-key';
  process.env.GROQ_MODEL = 'test-free-model';
  delete process.env.AI_TIMEOUT_MS;

  const originalFetch = globalThis.fetch;
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url: String(url), options });
    if (requests.length === 1) return new Response('{"error":{"message":"quota"}}', { status: 429 });
    return new Response('{"choices":[{"message":{"content":"A short answer."}}]}', { status: 200 });
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete process.env.AI_PROVIDER;
    delete process.env.GEMINI_API_KEY;
    delete process.env.GROQ_API_KEY;
    delete process.env.GROQ_MODEL;
    delete process.env.AI_TIMEOUT_MS;
  });

  const answer = await generateText({ prompt: 'Explain fractions.', maxTokens: 100 });

  assert.equal(answer, 'A short answer.');
  assert.equal(requests.length, 2);
  assert.match(requests[0].url, /generativelanguage\.googleapis\.com/);
  assert.match(requests[1].url, /api\.groq\.com/);
});

test('AI stays disabled for Groq until a free-plan model is explicitly selected', async (t) => {
  process.env.AI_PROVIDER = 'groq';
  process.env.GROQ_API_KEY = 'test-groq-key';
  delete process.env.GROQ_MODEL;
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = async () => {
    called = true;
    throw new Error('Mock fetch should not run.');
  };
  t.after(() => {
    globalThis.fetch = originalFetch;
    delete process.env.AI_PROVIDER;
    delete process.env.GROQ_API_KEY;
    delete process.env.GROQ_MODEL;
  });

  assert.equal(aiStatus().enabled, false);
  assert.match(aiStatus().message, /GROQ_MODEL/);
  await assert.rejects(generateText({ prompt: 'Test' }), { status: 503 });
  assert.equal(called, false);
});
