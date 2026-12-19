import assert from 'node:assert/strict';
import test from 'node:test';
import { createOcrService } from '../server/ocr.js';
import { makeTestPng, startTestServer } from './helpers.js';

function completed(data) {
  return Response.json({
    status: 'completed',
    output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(data) }] }],
  });
}

test('OpenAI dashboard upload and receipt use strict schemas and keep the key private', async () => {
  const requests = [];
  const ocrOptions = {
    provider: 'openai',
    apiKey: 'fake-test-key',
    fetch: async (url, options) => {
      const body = JSON.parse(options.body);
      requests.push({ url, body, headers: options.headers });
      if (body.text.format.schema.properties.card) {
        return completed({ liters: 20, amount: 35000, card: null, readable: true, confidence: 0.9 });
      }
      return completed({ odometer: 12345, unit: 'km', readable: true, confidence: 0.95 });
    },
  };
  const server = await startTestServer({ ocrOptions });
  try {
    const health = await server.req('/health');
    assert.equal(health.data.ocr.provider, 'openai');
    assert.equal(JSON.stringify(health.data).includes(ocrOptions.apiKey), false);
    const draft = await server.req('/trips', {
      method: 'POST', user: 1, body: { vehicle: 1, project: 1, origin: 'A', destination: 'B' },
    });
    const photo = await server.uploadPhoto(draft.data.id, 'start', makeTestPng(1));
    assert.equal(photo.data.first_odo, 12345);
    assert.equal(photo.data.ocr.provider, 'openai');
    const receipt = await createOcrService(ocrOptions).analyzeReceipt(makeTestPng(2), 'image/png');
    assert.equal(receipt.amount, 35000);
    assert.equal(requests.length, 2);
    for (const { url, body, headers } of requests) {
      assert.equal(url, 'https://api.openai.com/v1/responses');
      assert.equal(headers.Authorization, 'Bearer fake-test-key');
      assert.equal(body.store, false);
      assert.equal(body.text.format.strict, true);
      assert.equal(body.text.format.schema.additionalProperties, false);
      assert.match(body.input[0].content[0].image_url, /^data:image\/png;base64,/);
    }
    assert.ok(requests[1].body.text.format.schema.properties.card.enum.includes(null));
  } finally {
    await server.stop();
  }
});

test('Missing key, failed or incomplete response and miles require manual entry', async () => {
  let calls = 0;
  const options = {
    provider: 'openai',
    apiKey: '',
    fetch: async () => {
      calls++;
      return new Response(null, { status: 401 });
    },
  };
  const read = () => createOcrService(options).analyzeDashboard(makeTestPng());
  assert.equal((await read()).odometer, null);
  assert.equal(calls, 0);
  options.apiKey = 'fake-test-key';
  assert.equal((await read()).reason, 'API_ERROR');
  assert.equal(calls, 1);
  options.fetch = async () => Response.json({ status: 'incomplete' });
  assert.equal((await read()).odometer, null);
  options.fetch = async () => completed({ odometer: 55, unit: 'mi', readable: true });
  assert.equal((await read()).odometer, null);
});
