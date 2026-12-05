import test from 'node:test';
import assert from 'node:assert/strict';
import { pickGeminiModel, geminiTransport, chainTransport, LlmUnavailable, describeKey } from '../src/pipeline/llm.js';

test('Gemini model picker prefers newest stable flash-lite and skips previews/specialised models', () => {
  const gc = ['generateContent'];
  const models = [
    { name: 'models/gemini-3.1-flash-lite', supportedGenerationMethods: gc },
    { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: gc },
    { name: 'models/gemini-3.6-flash-lite-preview', supportedGenerationMethods: gc },
    { name: 'models/gemini-3.8-flash', supportedGenerationMethods: gc },
    { name: 'models/gemini-3.1-flash-lite-image', supportedGenerationMethods: gc },
    { name: 'models/gemini-embedding-001', supportedGenerationMethods: ['embedContent'] },
  ];
  assert.equal(pickGeminiModel(models), 'gemini-3.5-flash-lite');
  assert.equal(pickGeminiModel(models.filter((m) => !/lite/.test(m.name))), 'gemini-3.8-flash');
  assert.equal(pickGeminiModel([]), null);
});

test('Gemini transport sends the key as a header, discovers a model and parses the reply', async () => {
  const calls = [];
  const fake = async (url, opts) => {
    calls.push({ url, opts });
    if (url.includes('/models?')) return new Response(JSON.stringify({ models: [{ name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }] }));
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"a":1}' }] } }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 4 } }));
  };
  const t = geminiTransport({ geminiApiKey: ' AIzaTEST ', llmTimeoutMs: 1000, geminiMinIntervalMs: 0 }, fake);
  const r = await t({ system: 's', user: 'u', maxTokens: 100 });
  assert.equal(r.text, '{"a":1}');
  assert.equal(r.provider, 'gemini');
  assert.equal(r.free, true);
  assert.ok(calls[1].url.endsWith('/models/gemini-3.5-flash-lite:generateContent'));
  assert.equal(calls[1].opts.headers['x-goog-api-key'], 'AIzaTEST');
  assert.ok(!calls.some((c) => c.url.includes('AIza')), 'key never in URL');
});

test('chain transport falls back to the next provider when one is unavailable', async () => {
  const bad = async () => { throw new LlmUnavailable('Gemini HTTP 429'); };
  bad.label = () => 'gemini';
  const good = async () => ({ text: '{}', provider: 'groq' });
  good.label = () => 'groq';
  assert.equal((await chainTransport([bad, good])({})).provider, 'groq');
  await assert.rejects(chainTransport([bad, bad])({}), /All providers failed/);
});

test('describeKey never reveals the key', () => {
  const d = describeKey('AIzaSyEXAMPLEEXAMPLEEXAMPLEEXAMPLE123');
  assert.match(d, /^google-gemini-key len=\d+$/);
  assert.equal(describeKey(''), 'empty');
});

import { pickXaiModel, xaiTransport } from '../src/pipeline/llm.js';
test('xAI picker chooses the cheapest general Grok text model', () => {
  const models = [
    { id: 'grok-4.7', prompt_text_token_price: 20000 },
    { id: 'grok-4-1-fast-non-reasoning', prompt_text_token_price: 2000 },
    { id: 'grok-4-1-fast-reasoning', prompt_text_token_price: 2000 },
    { id: 'grok-code-fast-1', prompt_text_token_price: 1000 },
    { id: 'grok-imagine-image' },
  ];
  assert.equal(pickXaiModel(models), 'grok-4-1-fast-non-reasoning');
});
test('xAI transport is billed (not free) and uses a bearer header', async () => {
  const calls = [];
  const fake = async (url, opts) => { calls.push({ url, opts });
    return new Response(JSON.stringify({ model: 'grok-x', choices: [{ message: { content: '{}' } }], usage: { prompt_tokens: 5, completion_tokens: 2 } })); };
  const r = await xaiTransport({ xaiApiKey: 'xai-TEST', xaiModel: 'grok-x', llmTimeoutMs: 1000 }, fake)({ system: 's', user: 'u', maxTokens: 10 });
  assert.equal(r.free, false);
  assert.equal(calls[0].opts.headers.authorization, 'Bearer xai-TEST');
});

import { pickGeminiModels } from '../src/pipeline/llm.js';
test('Gemini falls over to the second Flash-Lite model when the first daily quota is used up', async () => {
  const gc = ['generateContent'];
  assert.deepEqual(pickGeminiModels([{ name: 'models/gemini-3.1-flash-lite', supportedGenerationMethods: gc }, { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: gc }, { name: 'models/gemini-3.8-flash', supportedGenerationMethods: gc }]),
    ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite']);
  const used = [];
  const fake = async (url) => {
    if (url.includes('/models?')) return new Response(JSON.stringify({ models: [{ name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: gc }, { name: 'models/gemini-3.1-flash-lite', supportedGenerationMethods: gc }] }));
    used.push(url.includes('3.5') ? '3.5' : '3.1');
    if (url.includes('3.5')) return new Response(JSON.stringify({ error: { message: 'You exceeded your current quota' } }), { status: 429 });
    return new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{}' }] } }] }));
  };
  const t = geminiTransport({ geminiApiKey: 'k', llmTimeoutMs: 1000, geminiMinIntervalMs: 0 }, fake);
  assert.equal((await t({ system: 's', user: 'u', maxTokens: 10 })).model, 'gemini-3.1-flash-lite');
  await t({ system: 's', user: 'u', maxTokens: 10 });
  assert.deepEqual(used, ['3.5', '3.1', '3.1'], 'exhausted model is skipped afterwards');
});

import { pacificDayStart } from '../src/pipeline/llm.js';
test('Gemini keeps the last requests of the day for the briefing', async () => {
  const gc = ['generateContent'];
  const fake = async (url) => (url.includes('/models?') ? new Response(JSON.stringify({ models: [{ name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: gc }] }))
    : new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: '{}' }] } }] })));
  const t = geminiTransport({ geminiApiKey: 'k', llmTimeoutMs: 1000, geminiMinIntervalMs: 0, geminiUsage: () => 475, geminiCapOf: () => 500, geminiReserve: 30 }, fake);
  await assert.rejects(t({ system: 's', user: 'u', maxTokens: 10 }), /reserved for the briefing/);
  assert.equal((await t({ system: 's', user: 'u', maxTokens: 10, priority: true })).provider, 'gemini');
});
test('Gemini quota day starts at midnight Pacific', () => {
  assert.equal(pacificDayStart(new Date('2026-12-05T14:00:00Z')).toISOString(), '2026-12-05T08:00:00.000Z');
  assert.equal(pacificDayStart(new Date('2026-12-05T07:00:00Z')).toISOString(), '2026-12-04T08:00:00.000Z');
});
