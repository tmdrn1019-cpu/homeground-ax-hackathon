import test from 'node:test';
import assert from 'node:assert/strict';
import { createOcrService } from '../server/ocr.js';

test('company demo serializes OCR, uses Qwen schemas and never sends without key', async () => {
  const requests = [];
  let active = 0, peak = 0;
  const options = {
    provider: 'local', companyDemo: true, localModel: 'qwen3.5:27b',
    localBaseUrl: 'http://192.168.51.238/llm/v1', apiKey: 'test-only',
    fetch: async (url, request) => {
      const body = JSON.parse(request.body);
      requests.push({ url, request, body });
      peak = Math.max(peak, ++active);
      await new Promise(resolve => setTimeout(resolve, 10));
      active--;
      const data = { odometer: 12345, unit: 'km', liters: 20, amount: 35000, card: null,
        readable: true, confidence: 0.95, reason: null, evidence: 'sample' };
      return Response.json({ choices: [{ message: { content: JSON.stringify(data) } }] });
    },
  };
  const image = Buffer.from('sample');
  await createOcrService({ ...options, apiKey: '' }).analyzeDashboard(image);
  assert.equal(requests.length, 0);
  const service = createOcrService(options);
  const [dashboard, receipt] = await Promise.all([service.analyzeDashboard(image), service.analyzeReceipt(image)]);
  assert.equal(peak, 1);
  assert.equal(dashboard.odometer, 12345);
  assert.equal(receipt.amount, 35000);
  assert.deepEqual(requests.map(r => r.body.response_format.json_schema.name), ['odometer_reading', 'fuel_receipt']);
  for (const { url, request, body } of requests) {
    assert.equal(url, options.localBaseUrl + '/chat/completions');
    assert.equal(request.headers.Authorization, 'Bearer test-only');
    assert.ok(request.signal);
    assert.equal(body.reasoning_effort, 'none');
    assert.equal(body.model, options.localModel);
    assert.equal(body.messages[1].content[1].type, 'image_url');
  }
});
