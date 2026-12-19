import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { ODOMETER_PROMPT, getLastOcrError, readOdometer } from '../server/ocr.js';

const TINY_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c6360000000020001e221bc330000000049454e44ae426082',
  'hex',
);

const ENV_KEYS = [
  'AI_PROVIDER',
  'GEMINI_API_KEY',
  'GEMINI_MODEL',
  'LLM_BASE_URL',
  'LLM_KEY',
  'LLM_MODEL',
];

function createMockFetch(handler) {
  const calls = [];
  globalThis.fetch = async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input.url;
    const headers = init.headers || (input instanceof Request ? Object.fromEntries(input.headers.entries()) : {});
    const body = typeof init.body === 'string' ? init.body : null;
    calls.push({ url, init, headers, body });
    return handler(url, init, calls.length);
  };
  return calls;
}

describe('AI_PROVIDER routing in readOdometer', () => {
  let savedFetch;
  let savedEnv;

  beforeEach(() => {
    savedFetch = globalThis.fetch;
    savedEnv = {};
    for (const key of ENV_KEYS) {
      savedEnv[key] = process.env[key];
      delete process.env[key];
    }
  });

  afterEach(() => {
    globalThis.fetch = savedFetch;
    for (const key of ENV_KEYS) {
      if (savedEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = savedEnv[key];
      }
    }
  });

  it('routes to Gemini when AI_PROVIDER is unset', async () => {
    process.env.GEMINI_API_KEY = 'fake-gemini-key';
    process.env.LLM_BASE_URL = 'http://127.0.0.1:9999/llm/v1';

    const calls = createMockFetch(async () => new Response(
      JSON.stringify({
        candidates: [{
          content: {
            parts: [{ text: JSON.stringify({ odometer_km: 12345, confidence: 0.92 }) }],
          },
        }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ));

    const result = await readOdometer(TINY_PNG, 'image/png');
    assert.deepEqual(result, { km: 12345, confidence: 0.92 });
    assert.equal(calls.length, 1);
    assert.ok(calls[0].url.includes('generativelanguage.googleapis.com'));
    assert.ok(!calls[0].url.includes('127.0.0.1:9999'));
  });

  it('routes to Gemini when AI_PROVIDER=gemini', async () => {
    process.env.AI_PROVIDER = 'gemini';
    process.env.GEMINI_API_KEY = 'fake-gemini-key';
    process.env.LLM_BASE_URL = 'http://127.0.0.1:9999/llm/v1';

    const calls = createMockFetch(async () => new Response(
      JSON.stringify({
        candidates: [{
          content: {
            parts: [{ text: JSON.stringify({ odometer_km: 54321, confidence: 0.88 }) }],
          },
        }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ));

    const result = await readOdometer(TINY_PNG, 'image/png');
    assert.deepEqual(result, { km: 54321, confidence: 0.88 });
    assert.equal(calls.length, 1);
    assert.ok(calls[0].url.includes('generativelanguage.googleapis.com'));
    assert.ok(!calls[0].url.includes('127.0.0.1:9999'));
  });

  it('routes to local LLM when AI_PROVIDER=local and parses odometer response', async () => {
    process.env.AI_PROVIDER = 'local';
    process.env.LLM_BASE_URL = 'http://127.0.0.1:9999/llm/v1/';
    process.env.LLM_KEY = 'sk-student-fake-key';

    const calls = createMockFetch(async () => new Response(
      JSON.stringify({
        choices: [{
          message: {
            content: '{"odometer_km":25086,"confidence":0.9}',
          },
        }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ));

    const result = await readOdometer(TINY_PNG, 'image/png');
    assert.deepEqual(result, { km: 25086, confidence: 0.9 });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, 'http://127.0.0.1:9999/llm/v1/chat/completions');
    assert.equal(calls[0].init.method, 'POST');
    assert.equal(calls[0].headers.Authorization, 'Bearer sk-student-fake-key');
    assert.equal(calls[0].headers['Content-Type'], 'application/json');
    assert.ok(calls[0].init.signal instanceof AbortSignal);

    const parsedBody = JSON.parse(calls[0].body);
    assert.equal(parsedBody.model, 'qwen3.5:27b');
    assert.equal(parsedBody.temperature, 0);
    assert.equal(parsedBody.reasoning_effort, 'none');
    assert.equal(parsedBody.response_format.type, 'json_schema');
    assert.equal(parsedBody.response_format.json_schema.name, 'odometer');
    assert.equal(parsedBody.response_format.json_schema.strict, true);
    assert.deepEqual(parsedBody.response_format.json_schema.schema, {
      type: 'object',
      properties: {
        odometer_km: { type: ['integer', 'null'] },
        confidence: { type: 'number' },
      },
      required: ['odometer_km', 'confidence'],
      additionalProperties: false,
    });

    assert.equal(parsedBody.messages.length, 1);
    assert.equal(parsedBody.messages[0].role, 'user');
    const [textPart, imagePart] = parsedBody.messages[0].content;
    assert.deepEqual(textPart, { type: 'text', text: ODOMETER_PROMPT });
    assert.equal(imagePart.type, 'image_url');
    assert.equal(
      imagePart.image_url.url,
      `data:image/png;base64,${TINY_PNG.toString('base64')}`,
    );
  });

  it('uses LLM_MODEL when set in local mode', async () => {
    process.env.AI_PROVIDER = 'local';
    process.env.LLM_BASE_URL = 'http://127.0.0.1:9999/llm/v1';
    process.env.LLM_KEY = 'sk-student-fake-key';
    process.env.LLM_MODEL = 'qwen3.5:custom';

    const calls = createMockFetch(async () => new Response(
      JSON.stringify({
        choices: [{ message: { content: '{"odometer_km":100,"confidence":0.8}' } }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ));

    const result = await readOdometer(TINY_PNG, 'image/png');
    assert.deepEqual(result, { km: 100, confidence: 0.8 });
    assert.equal(calls.length, 1);
    assert.equal(JSON.parse(calls[0].body).model, 'qwen3.5:custom');
  });

  it('returns null without retry and redacts key on HTTP 500 in local mode', async () => {
    process.env.AI_PROVIDER = 'local';
    process.env.LLM_BASE_URL = 'http://127.0.0.1:9999/llm/v1';
    process.env.LLM_KEY = 'sk-secret-do-not-leak';

    const calls = createMockFetch(async () => new Response(
      'Internal error with sk-secret-do-not-leak',
      { status: 500, statusText: 'Internal Server Error' },
    ));

    const result = await readOdometer(TINY_PNG, 'image/png');
    assert.equal(result, null);
    assert.equal(calls.length, 1);

    const err = getLastOcrError();
    assert.ok(typeof err === 'string' && err.includes('500'));
    assert.ok(!err.includes('sk-secret-do-not-leak'));
  });

  it('returns null without retry when local response body is not JSON', async () => {
    process.env.AI_PROVIDER = 'local';
    process.env.LLM_BASE_URL = 'http://127.0.0.1:9999/llm/v1';
    process.env.LLM_KEY = 'sk-secret-do-not-leak';

    const calls = createMockFetch(async () => new Response(
      '<html>bad gateway sk-secret-do-not-leak</html>',
      { status: 200, headers: { 'content-type': 'text/html' } },
    ));

    const result = await readOdometer(TINY_PNG, 'image/png');
    assert.equal(result, null);
    assert.equal(calls.length, 1);

    const err = getLastOcrError();
    assert.ok(typeof err === 'string' && err.length > 0);
    assert.ok(!err.includes('sk-secret-do-not-leak'));
  });

  it('returns null without retry when local choice content is not valid JSON', async () => {
    process.env.AI_PROVIDER = 'local';
    process.env.LLM_BASE_URL = 'http://127.0.0.1:9999/llm/v1';
    process.env.LLM_KEY = 'sk-secret-do-not-leak';

    const calls = createMockFetch(async () => new Response(
      JSON.stringify({
        choices: [{ message: { content: 'unparseable text' } }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ));

    const result = await readOdometer(TINY_PNG, 'image/png');
    assert.equal(result, null);
    assert.equal(calls.length, 1);
    assert.ok(typeof getLastOcrError() === 'string' && getLastOcrError().length > 0);
  });

  it('returns null without retry when local returns odometer_km: null', async () => {
    process.env.AI_PROVIDER = 'local';
    process.env.LLM_BASE_URL = 'http://127.0.0.1:9999/llm/v1';
    process.env.LLM_KEY = 'sk-secret-do-not-leak';

    const calls = createMockFetch(async () => new Response(
      JSON.stringify({
        choices: [{ message: { content: '{"odometer_km":null,"confidence":0.2}' } }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ));

    const result = await readOdometer(TINY_PNG, 'image/png');
    assert.equal(result, null);
    assert.equal(calls.length, 1);
  });

  it('returns null without retry and redacts key when fetch rejects with AbortError', async () => {
    process.env.AI_PROVIDER = 'local';
    process.env.LLM_BASE_URL = 'http://127.0.0.1:9999/llm/v1';
    process.env.LLM_KEY = 'sk-secret-do-not-leak';

    const calls = createMockFetch(async () => {
      const abortErr = new DOMException('The operation was aborted for sk-secret-do-not-leak', 'AbortError');
      throw abortErr;
    });

    const result = await readOdometer(TINY_PNG, 'image/png');
    assert.equal(result, null);
    assert.equal(calls.length, 1);

    const err = getLastOcrError();
    assert.ok(typeof err === 'string' && err.length > 0);
    assert.ok(!err.includes('sk-secret-do-not-leak'));
  });

  it('returns null with 0 fetch calls when LLM_BASE_URL or LLM_KEY is missing in local mode', async () => {
    const calls = createMockFetch(async () => {
      throw new Error('fetch should not be called');
    });

    process.env.AI_PROVIDER = 'local';
    process.env.LLM_KEY = 'sk-secret';
    assert.equal(await readOdometer(TINY_PNG, 'image/png'), null);
    assert.equal(calls.length, 0);

    delete process.env.LLM_KEY;
    process.env.LLM_BASE_URL = 'http://127.0.0.1:9999/llm/v1';
    assert.equal(await readOdometer(TINY_PNG, 'image/png'), null);
    assert.equal(calls.length, 0);
  });

  it('returns null with 0 fetch calls and sets error for unknown AI_PROVIDER', async () => {
    process.env.AI_PROVIDER = 'unknown-provider';
    process.env.GEMINI_API_KEY = 'fake-gemini-key';
    process.env.LLM_BASE_URL = 'http://127.0.0.1:9999/llm/v1';
    process.env.LLM_KEY = 'sk-secret';

    const calls = createMockFetch(async () => {
      throw new Error('fetch should not be called');
    });

    const result = await readOdometer(TINY_PNG, 'image/png');
    assert.equal(result, null);
    assert.equal(calls.length, 0);
    const err = getLastOcrError();
    assert.ok(typeof err === 'string' && err.includes('unknown-provider'));
  });
});
