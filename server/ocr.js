import { GoogleGenAI, Type } from '@google/genai';

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const DEFAULT_OPENAI_MODEL = 'gpt-5.4-mini';
const DEFAULT_LOCAL_LLM_MODEL = 'default';
const OPENAI_RESPONSES_URL = 'https://api.openai.com/v1/responses';

const ODOMETER_SYSTEM_PROMPT = `You are a high-precision automotive instrument cluster OCR system.
Extract ONLY the vehicle's cumulative total odometer (ODO / TOTAL) reading in kilometers (km) from the entire dashboard photo.

STRICT RULES:
1. Extract ONLY cumulative odometer (ODO / TOTAL).
2. NEVER confuse odometer with:
   - TRIP A / TRIP B (trip meter, usually smaller numbers or decimal like 123.4)
   - Range / Distance to Empty (주행 가능 거리, icon with fuel pump + arrow)
   - Current speed (km/h, large digital speed display)
   - Average fuel economy (km/L, L/100km)
   - RPM / tachometer
   - Outside temperature (°C)
   - Clock / time (HH:MM)
3. Do not assume any fixed screen coordinates; locate the cumulative odometer anywhere on any vehicle cluster (analog, hybrid, full-digital, EV, Hyundai, Kia, Genesis, Renault, KG Mobility, foreign cars).
4. If the odometer is shown in miles (mi), set unit="mi"; otherwise unit="km".
5. If the odometer digits are obscured, severely blurred, cut off, glared out, or not present in the image, set odometer=null, readable=false, confidence=0, and explain briefly in Korean in "reason". NEVER guess or output 0 when unreadable.
6. Return ONLY valid JSON matching the schema.`;

const GEMINI_ODOMETER_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    odometer: {
      type: Type.INTEGER,
      nullable: true,
      description: 'Cumulative total odometer reading as a non-negative integer, or null if unreadable.',
    },
    unit: {
      type: Type.STRING,
      description: 'Unit of the odometer reading, normally "km".',
    },
    readable: {
      type: Type.BOOLEAN,
      description: 'True only if the cumulative odometer digits are clearly readable.',
    },
    confidence: {
      type: Type.NUMBER,
      description: 'Confidence score between 0.0 and 1.0.',
    },
    evidence: {
      type: Type.STRING,
      nullable: true,
      description: 'Brief explanation in Korean of where/how the ODO reading was identified and distinguished from TRIP/range.',
    },
    reason: {
      type: Type.STRING,
      nullable: true,
      description: 'Failure reason in Korean if unreadable, otherwise null.',
    },
  },
  required: ['odometer', 'unit', 'readable', 'confidence', 'evidence', 'reason'],
};

const OPENAI_ODOMETER_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    odometer: { type: ['integer', 'null'] },
    unit: { type: 'string', enum: ['km', 'mi'] },
    readable: { type: 'boolean' },
    confidence: { type: 'number' },
    evidence: { type: ['string', 'null'] },
    reason: { type: ['string', 'null'] },
  },
  required: ['odometer', 'unit', 'readable', 'confidence', 'evidence', 'reason'],
};

const RECEIPT_SYSTEM_PROMPT = `You are a Korean fuel receipt OCR specialist.
Extract fuel volume in liters, total payment amount in KRW, and payment card type from the fuel receipt photo.

STRICT RULES:
1. liters: numeric fuel volume in L (e.g., 20.5). Null if unreadable.
2. amount: integer total payment amount in KRW (e.g., 32000). Null if unreadable.
3. card: "corporate" if 법인카드 / 기업카드 / 회사명의 is indicated, "personal" if 개인카드 is indicated, or null if uncertain.
4. Never fabricate values. Set unreadable fields to null and explain in Korean in "reason".
5. Return ONLY valid JSON matching the schema.`;

const GEMINI_RECEIPT_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    liters: { type: Type.NUMBER, nullable: true },
    amount: { type: Type.INTEGER, nullable: true },
    card: { type: Type.STRING, nullable: true, enum: ['corporate', 'personal'] },
    readable: { type: Type.BOOLEAN },
    confidence: { type: Type.NUMBER },
    evidence: { type: Type.STRING, nullable: true },
    reason: { type: Type.STRING, nullable: true },
  },
  required: ['liters', 'amount', 'card', 'readable', 'confidence', 'evidence', 'reason'],
};

const OPENAI_RECEIPT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    liters: { type: ['number', 'null'] },
    amount: { type: ['integer', 'null'] },
    card: { type: ['string', 'null'], enum: ['corporate', 'personal', null] },
    readable: { type: 'boolean' },
    confidence: { type: 'number' },
    evidence: { type: ['string', 'null'] },
    reason: { type: ['string', 'null'] },
  },
  required: ['liters', 'amount', 'card', 'readable', 'confidence', 'evidence', 'reason'],
};

function sanitizeOdometerResult(raw, meta) {
  const unit = typeof raw?.unit === 'string' && raw.unit.trim() ? raw.unit.trim().toLowerCase() : 'km';
  // Reject non-km units (e.g., miles) so manual km entry is required instead of saving wrong distance
  if (unit !== 'km') {
    return {
      odometer: null,
      unit,
      readable: false,
      confidence: 0,
      evidence: typeof raw?.evidence === 'string' ? raw.evidence.trim() : null,
      reason: 'UNIT_NOT_KM',
      ...meta,
    };
  }

  const odoVal =
    typeof raw?.odometer === 'number' && Number.isSafeInteger(raw.odometer) && raw.odometer >= 0 && raw.odometer <= 99999999
      ? raw.odometer
      : null;
  const readable = Boolean(raw?.readable) && odoVal !== null;
  const confidence =
    typeof raw?.confidence === 'number' && Number.isFinite(raw.confidence)
      ? Math.max(0, Math.min(1, Number(raw.confidence.toFixed(3))))
      : readable
        ? 0.8
        : 0;

  return {
    odometer: readable ? odoVal : null,
    unit: 'km',
    readable,
    confidence,
    evidence: typeof raw?.evidence === 'string' ? raw.evidence.trim() : null,
    reason: readable ? null : (typeof raw?.reason === 'string' && raw.reason.trim() ? raw.reason.trim() : 'UNREADABLE'),
    ...meta,
  };
}

function sanitizeReceiptResult(raw, meta) {
  const liters =
    typeof raw?.liters === 'number' && Number.isFinite(raw.liters) && raw.liters > 0 && raw.liters <= 1000
      ? Number(raw.liters.toFixed(2))
      : null;
  const amount =
    typeof raw?.amount === 'number' && Number.isSafeInteger(raw.amount) && raw.amount >= 0 && raw.amount <= 100000000
      ? raw.amount
      : null;
  const card = raw?.card === 'corporate' || raw?.card === 'personal' ? raw.card : null;
  const readable = Boolean(raw?.readable) && (liters !== null || amount !== null);
  const confidence =
    typeof raw?.confidence === 'number' && Number.isFinite(raw.confidence)
      ? Math.max(0, Math.min(1, Number(raw.confidence.toFixed(3))))
      : readable
        ? 0.8
        : 0;

  return {
    liters,
    amount,
    card,
    readable,
    confidence,
    evidence: typeof raw?.evidence === 'string' ? raw.evidence.trim() : null,
    reason: readable ? null : (typeof raw?.reason === 'string' && raw.reason.trim() ? raw.reason.trim() : 'UNREADABLE'),
    ...meta,
  };
}

export function getOcrConfig(override = {}) {
  const requestedMode = (override.provider || process.env.AI_PROVIDER || process.env.OCR_PROVIDER || 'auto').toLowerCase();
  const hasExplicitKey = Object.hasOwn(override, 'apiKey');

  const geminiKey = hasExplicitKey && requestedMode === 'gemini'
    ? (override.apiKey ?? '')
    : (process.env.GEMINI_API_KEY ?? '');
  const openaiKey = hasExplicitKey && requestedMode === 'openai'
    ? (override.apiKey ?? '')
    : (override.openaiApiKey ?? process.env.OPENAI_API_KEY ?? '');
  const localKey = hasExplicitKey && requestedMode === 'local'
    ? (override.apiKey ?? '')
    : (override.localApiKey ?? process.env.LLM_KEY ?? process.env.LOCAL_LLM_API_KEY ?? '');
  const localBaseUrl = String(override.localBaseUrl ?? process.env.LLM_BASE_URL ?? process.env.LOCAL_LLM_BASE_URL ?? '').replace(/\/+$/, '');

  const geminiModel = override.model || process.env.GEMINI_MODEL || DEFAULT_GEMINI_MODEL;
  const openaiModel = override.openaiModel || override.model || process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL;
  const localModel = override.localModel || override.model || process.env.LLM_MODEL || process.env.LOCAL_LLM_MODEL || DEFAULT_LOCAL_LLM_MODEL;

  let provider = requestedMode;
  if (provider === 'auto') {
    if (localBaseUrl && localKey) provider = 'local';
    else if (geminiKey) provider = 'gemini';
    else if (openaiKey) provider = 'openai';
    else provider = 'manual';
  }

  const model = provider === 'local' ? localModel : provider === 'openai' ? openaiModel : geminiModel;
  const apiKey = provider === 'local' ? localKey : provider === 'openai' ? openaiKey : geminiKey;
  return { apiKey, model, provider, localBaseUrl };
}

function extractOpenAiOutputText(payload) {
  if (!payload || payload.status !== 'completed') return null;
  if (typeof payload.output_text === 'string' && payload.output_text.trim()) {
    return payload.output_text;
  }
  const outputs = Array.isArray(payload.output) ? payload.output : [];
  for (const item of outputs) {
    if (item?.type === 'message' && Array.isArray(item.content)) {
      for (const part of item.content) {
        if (part?.type === 'output_text' && typeof part.text === 'string' && part.text.trim()) {
          return part.text;
        }
      }
    }
  }
  return null;
}

async function callOpenAiResponses({ fetchImpl, apiKey, model, systemPrompt, userPrompt, schemaName, schema, buffer, mimeType }) {
  const dataUrl = `data:${mimeType};base64,${buffer.toString('base64')}`;
  const res = await fetchImpl(OPENAI_RESPONSES_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      store: false,
      instructions: systemPrompt,
      input: [
        {
          role: 'user',
          content: [
            { type: 'input_image', image_url: dataUrl, detail: 'high' },
            { type: 'input_text', text: userPrompt },
          ],
        },
      ],
      text: {
        format: {
          type: 'json_schema',
          name: schemaName,
          strict: true,
          schema,
        },
      },
    }),
  });

  if (!res.ok) {
    throw new Error(`OPENAI_HTTP_${res.status}`);
  }
  const payload = await res.json();
  const text = extractOpenAiOutputText(payload);
  if (!text) {
    return null;
  }
  return JSON.parse(text);
}

async function callLocalChatCompletions({ companyDemo, schema, schemaName, fetchImpl, baseUrl, apiKey, model, systemPrompt, userPrompt, buffer, mimeType }) {
  const dataUrl = `data:${mimeType};base64,${buffer.toString('base64')}`;
  const url = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

  const res = await fetchImpl(url, {
    method: 'POST',
    headers,
    ...(companyDemo ? { signal: AbortSignal.timeout(120000), redirect: 'error' } : {}),
    body: JSON.stringify({
      model,
      ...(companyDemo ? {
        reasoning_effort: 'none',
        response_format: { type: 'json_schema', json_schema: { name: schemaName, schema } },
      } : {}),
      temperature: 0,
      messages: [
        { role: 'system', content: systemPrompt },
        {
          role: 'user',
          content: [
            { type: 'text', text: userPrompt },
            { type: 'image_url', image_url: { url: dataUrl, detail: 'high' } },
          ],
        },
      ],
    }),
  });

  if (!res.ok) {
    throw new Error(`LOCAL_LLM_HTTP_${res.status}`);
  }
  const payload = await res.json();
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content !== 'string' || !content.trim()) return null;
  // Handle optional markdown ```json ... ``` fences from local models
  const cleaned = content.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  return JSON.parse(jsonMatch ? jsonMatch[0] : cleaned);
}

export function createOcrService(options = {}) {
  let pending = Promise.resolve();
  function localRequest(params) {
    if (!options.companyDemo) return callLocalChatCompletions(params);
    if (!params.apiKey) throw new Error('MISSING_LLM_KEY');
    const job = pending.then(() => callLocalChatCompletions({ ...params, companyDemo: true }));
    pending = job.catch(() => {});
    return job;
  }
  let cachedGemini = null;
  let cachedGeminiKey = null;
  const fetchImpl = options.fetch || globalThis.fetch;

  function getGeminiClient(apiKey) {
    if (!cachedGemini || cachedGeminiKey !== apiKey) {
      cachedGemini = new GoogleGenAI({ apiKey });
      cachedGeminiKey = apiKey;
    }
    return cachedGemini;
  }

  async function analyzeDashboard(buffer, mimeType = 'image/jpeg', context = {}) {
    const started = Date.now();

    if (typeof options.customDashboardAnalyzer === 'function') {
      const out = await options.customDashboardAnalyzer(buffer, mimeType, context);
      return sanitizeOdometerResult(out, {
        provider: out?.provider || 'custom',
        model: out?.model || 'custom',
        latency_ms: Date.now() - started,
      });
    }

    const cfg = getOcrConfig(options);

    if (cfg.provider === 'manual' || (cfg.provider !== 'local' && !cfg.apiKey) || (cfg.provider === 'local' && !cfg.localBaseUrl)) {
      return {
        odometer: null,
        unit: 'km',
        readable: false,
        confidence: 0,
        evidence: null,
        reason: 'MANUAL_REQUIRED',
        provider: cfg.provider === 'gemini' || cfg.provider === 'openai' || cfg.provider === 'local' ? 'manual-fallback' : cfg.provider,
        model: cfg.model,
        latency_ms: Date.now() - started,
      };
    }

    if (cfg.provider === 'mock') {
      return sanitizeOdometerResult(
        {
          odometer: null,
          unit: 'km',
          readable: false,
          confidence: 0,
          evidence: null,
          reason: 'MOCK_MANUAL_REQUIRED',
        },
        {
          provider: 'mock',
          model: 'mock',
          latency_ms: Date.now() - started,
        }
      );
    }

    try {
      if (cfg.provider === 'local') {
        const parsed = await localRequest({
          schemaName: 'odometer_reading', schema: OPENAI_ODOMETER_SCHEMA,
          fetchImpl,
          baseUrl: cfg.localBaseUrl,
          apiKey: cfg.apiKey,
          model: cfg.model,
          systemPrompt: ODOMETER_SYSTEM_PROMPT,
          userPrompt:
            '이 자동차 계기판 사진에서 누적 주행거리(ODO)만 정확하게 읽어 {"odometer": 정수|null, "unit": "km", "readable": true|false, "confidence": 0~1, "evidence": "근거", "reason": null|"실패사유"} JSON으로만 반환하세요.',
          buffer,
          mimeType,
        });
        if (!parsed) {
          return {
            odometer: null,
            unit: 'km',
            readable: false,
            confidence: 0,
            evidence: null,
            reason: 'INCOMPLETE_RESPONSE',
            provider: 'local',
            model: cfg.model,
            latency_ms: Date.now() - started,
          };
        }
        return sanitizeOdometerResult(parsed, {
          provider: 'local',
          model: cfg.model,
          latency_ms: Date.now() - started,
        });
      }

      if (cfg.provider === 'openai') {
        const parsed = await callOpenAiResponses({
          fetchImpl,
          apiKey: cfg.apiKey,
          model: cfg.model,
          systemPrompt: ODOMETER_SYSTEM_PROMPT,
          userPrompt: '이 자동차 계기판 사진에서 누적 주행거리(ODO)만 정확하게 읽어 JSON으로 반환하세요.',
          schemaName: 'odometer_reading',
          schema: OPENAI_ODOMETER_SCHEMA,
          buffer,
          mimeType,
        });
        if (!parsed) {
          return {
            odometer: null,
            unit: 'km',
            readable: false,
            confidence: 0,
            evidence: null,
            reason: 'INCOMPLETE_RESPONSE',
            provider: 'openai',
            model: cfg.model,
            latency_ms: Date.now() - started,
          };
        }
        return sanitizeOdometerResult(parsed, {
          provider: 'openai',
          model: cfg.model,
          latency_ms: Date.now() - started,
        });
      }

      const ai = getGeminiClient(cfg.apiKey);
      const response = await ai.models.generateContent({
        model: cfg.model,
        contents: [
          {
            role: 'user',
            parts: [
              { text: '이 자동차 계기판 사진에서 누적 주행거리(ODO)만 정확하게 읽어 JSON으로 반환하세요.' },
              {
                inlineData: {
                  mimeType,
                  data: buffer.toString('base64'),
                },
              },
            ],
          },
        ],
        config: {
          systemInstruction: ODOMETER_SYSTEM_PROMPT,
          responseMimeType: 'application/json',
          responseSchema: GEMINI_ODOMETER_SCHEMA,
          temperature: 0,
        },
      });

      const parsed = JSON.parse(response?.text || '');
      return sanitizeOdometerResult(parsed, {
        provider: 'gemini',
        model: cfg.model,
        latency_ms: Date.now() - started,
      });
    } catch (err) {
      return {
        odometer: null,
        unit: 'km',
        readable: false,
        confidence: 0,
        evidence: null,
        reason: 'API_ERROR',
        provider: cfg.provider,
        model: cfg.model,
        latency_ms: Date.now() - started,
        error_type: err?.message || err?.name || 'Error',
      };
    }
  }

  async function analyzeReceipt(buffer, mimeType = 'image/jpeg', context = {}) {
    const started = Date.now();

    if (typeof options.customReceiptAnalyzer === 'function') {
      const out = await options.customReceiptAnalyzer(buffer, mimeType, context);
      return sanitizeReceiptResult(out, {
        provider: out?.provider || 'custom',
        model: out?.model || 'custom',
        latency_ms: Date.now() - started,
      });
    }

    const cfg = getOcrConfig(options);

    if (cfg.provider === 'manual' || cfg.provider === 'mock' || (cfg.provider !== 'local' && !cfg.apiKey) || (cfg.provider === 'local' && !cfg.localBaseUrl)) {
      return {
        liters: null,
        amount: null,
        card: null,
        readable: false,
        confidence: 0,
        evidence: null,
        reason: 'MANUAL_REQUIRED',
        provider: cfg.provider === 'gemini' || cfg.provider === 'openai' || cfg.provider === 'local' ? 'manual-fallback' : cfg.provider,
        model: cfg.model,
        latency_ms: Date.now() - started,
      };
    }

    try {
      if (cfg.provider === 'local') {
        const parsed = await localRequest({
          schemaName: 'fuel_receipt', schema: OPENAI_RECEIPT_SCHEMA,
          fetchImpl,
          baseUrl: cfg.localBaseUrl,
          apiKey: cfg.apiKey,
          model: cfg.model,
          systemPrompt: RECEIPT_SYSTEM_PROMPT,
          userPrompt:
            '이 주유 영수증 사진에서 {"liters": 숫자|null, "amount": 정수|null, "card": "corporate"|"personal"|null, "readable": true|false, "confidence": 0~1, "evidence": "근거", "reason": null|"사유"} JSON으로만 반환하세요.',
          buffer,
          mimeType,
        });
        if (!parsed) {
          return {
            liters: null,
            amount: null,
            card: null,
            readable: false,
            confidence: 0,
            evidence: null,
            reason: 'INCOMPLETE_RESPONSE',
            provider: 'local',
            model: cfg.model,
            latency_ms: Date.now() - started,
          };
        }
        return sanitizeReceiptResult(parsed, {
          provider: 'local',
          model: cfg.model,
          latency_ms: Date.now() - started,
        });
      }

      if (cfg.provider === 'openai') {
        const parsed = await callOpenAiResponses({
          fetchImpl,
          apiKey: cfg.apiKey,
          model: cfg.model,
          systemPrompt: RECEIPT_SYSTEM_PROMPT,
          userPrompt: '이 주유 영수증 사진에서 주유량(L), 결제금액(원), 카드 구분(법인/개인)을 JSON으로 반환하세요.',
          schemaName: 'fuel_receipt',
          schema: OPENAI_RECEIPT_SCHEMA,
          buffer,
          mimeType,
        });
        if (!parsed) {
          return {
            liters: null,
            amount: null,
            card: null,
            readable: false,
            confidence: 0,
            evidence: null,
            reason: 'INCOMPLETE_RESPONSE',
            provider: 'openai',
            model: cfg.model,
            latency_ms: Date.now() - started,
          };
        }
        return sanitizeReceiptResult(parsed, {
          provider: 'openai',
          model: cfg.model,
          latency_ms: Date.now() - started,
        });
      }

      const ai = getGeminiClient(cfg.apiKey);
      const response = await ai.models.generateContent({
        model: cfg.model,
        contents: [
          {
            role: 'user',
            parts: [
              { text: '이 주유 영수증 사진에서 주유량(L), 결제금액(원), 카드 구분(법인/개인)을 JSON으로 반환하세요.' },
              {
                inlineData: {
                  mimeType,
                  data: buffer.toString('base64'),
                },
              },
            ],
          },
        ],
        config: {
          systemInstruction: RECEIPT_SYSTEM_PROMPT,
          responseMimeType: 'application/json',
          responseSchema: GEMINI_RECEIPT_SCHEMA,
          temperature: 0,
        },
      });

      const parsed = JSON.parse(response?.text || '');
      return sanitizeReceiptResult(parsed, {
        provider: 'gemini',
        model: cfg.model,
        latency_ms: Date.now() - started,
      });
    } catch (err) {
      return {
        liters: null,
        amount: null,
        card: null,
        readable: false,
        confidence: 0,
        evidence: null,
        reason: 'API_ERROR',
        provider: cfg.provider,
        model: cfg.model,
        latency_ms: Date.now() - started,
        error_type: err?.message || err?.name || 'Error',
      };
    }
  }

  return {
    getConfig: () => {
      const cfg = getOcrConfig(options);
      return { provider: cfg.provider, model: cfg.model, configured: Boolean(cfg.apiKey) };
    },
    analyzeDashboard,
    analyzeReceipt,
  };
}

function toGeminiSchema(schema) {
  if (!schema || typeof schema !== 'object') return undefined;
  const typeMap = {
    object: Type.OBJECT,
    array: Type.ARRAY,
    string: Type.STRING,
    number: Type.NUMBER,
    integer: Type.INTEGER,
    boolean: Type.BOOLEAN,
  };
  const rawType = Array.isArray(schema.type) ? schema.type.find((t) => t !== 'null') : schema.type;
  const out = {};
  if (rawType && typeMap[rawType]) out.type = typeMap[rawType];
  if (Array.isArray(schema.type) && schema.type.includes('null')) out.nullable = true;
  if (schema.description) out.description = schema.description;
  if (Array.isArray(schema.enum)) out.enum = schema.enum.filter((v) => v !== null);
  if (schema.properties && typeof schema.properties === 'object') {
    out.properties = Object.fromEntries(
      Object.entries(schema.properties).map(([k, v]) => [k, toGeminiSchema(v)])
    );
  }
  if (Array.isArray(schema.required)) out.required = schema.required;
  if (schema.items) out.items = toGeminiSchema(schema.items);
  return out;
}

function parseJsonObjectFromText(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
  const parsed = JSON.parse(jsonMatch ? jsonMatch[0] : cleaned);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
}

/**
 * Text-only structured JSON LLM call reusing getOcrConfig() provider selection.
 * No automatic retries; enforces timeoutMs (default 30s).
 */
export async function generateTextJson({
  systemPrompt,
  userPrompt,
  schemaName = 'structured_response',
  jsonSchema,
  geminiSchema,
  timeoutMs = 30000,
  configOverride = {},
  fetchImpl,
  geminiClientFactory,
} = {}) {
  const cfg = getOcrConfig(configOverride);

  if (
    cfg.provider === 'manual' ||
    cfg.provider === 'mock' ||
    (cfg.provider !== 'local' && !cfg.apiKey) ||
    (cfg.provider === 'local' && !cfg.localBaseUrl)
  ) {
    return {
      ok: false,
      provider: cfg.provider,
      model: cfg.model,
      reason: 'MANUAL_REQUIRED',
      data: null,
    };
  }

  const fetchFn = fetchImpl || globalThis.fetch;
  const controller = new AbortController();
  let timedOut = false;
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort(new Error('TIMEOUT'));
      reject(new Error('TIMEOUT'));
    }, timeoutMs);
    if (typeof timer.unref === 'function') timer.unref();
  });

  try {
    const run = async () => {
      if (cfg.provider === 'local') {
        const url = cfg.localBaseUrl.endsWith('/chat/completions')
          ? cfg.localBaseUrl
          : `${cfg.localBaseUrl}/chat/completions`;
        const headers = { 'Content-Type': 'application/json' };
        if (cfg.apiKey) headers.Authorization = `Bearer ${cfg.apiKey}`;
        const body = {
          model: cfg.model,
          temperature: 0,
          reasoning_effort: 'none',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        };
        if (jsonSchema) {
          body.response_format = {
            type: 'json_schema',
            json_schema: {
              name: schemaName,
              strict: true,
              schema: jsonSchema,
            },
          };
        } else {
          body.response_format = { type: 'json_object' };
        }
        const res = await fetchFn(url, {
          method: 'POST',
          headers,
          body: JSON.stringify(body),
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`LOCAL_LLM_HTTP_${res.status}`);
        const payload = await res.json();
        const content = payload?.choices?.[0]?.message?.content;
        const parsed = parseJsonObjectFromText(content);
        if (!parsed) return null;
        return { ok: true, provider: 'local', model: cfg.model, data: parsed };
      }

      if (cfg.provider === 'openai') {
        const res = await fetchFn(OPENAI_RESPONSES_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${cfg.apiKey}`,
          },
          body: JSON.stringify({
            model: cfg.model,
            store: false,
            instructions: systemPrompt,
            input: [
              {
                role: 'user',
                content: [{ type: 'input_text', text: userPrompt }],
              },
            ],
            ...(jsonSchema
              ? {
                  text: {
                    format: {
                      type: 'json_schema',
                      name: schemaName,
                      strict: true,
                      schema: jsonSchema,
                    },
                  },
                }
              : {}),
          }),
          signal: controller.signal,
        });
        if (!res.ok) throw new Error(`OPENAI_HTTP_${res.status}`);
        const payload = await res.json();
        const text = extractOpenAiOutputText(payload);
        const parsed = parseJsonObjectFromText(text);
        if (!parsed) return null;
        return { ok: true, provider: 'openai', model: cfg.model, data: parsed };
      }

      // Gemini provider
      const ai = typeof geminiClientFactory === 'function'
        ? geminiClientFactory(cfg.apiKey)
        : new GoogleGenAI({ apiKey: cfg.apiKey });
      const resolvedGeminiSchema = geminiSchema || toGeminiSchema(jsonSchema);
      const response = await ai.models.generateContent({
        model: cfg.model,
        contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
        config: {
          systemInstruction: systemPrompt,
          responseMimeType: 'application/json',
          ...(resolvedGeminiSchema ? { responseSchema: resolvedGeminiSchema } : {}),
          temperature: 0,
          abortSignal: controller.signal,
        },
      });
      const parsed = parseJsonObjectFromText(response?.text || '');
      if (!parsed) return null;
      return { ok: true, provider: 'gemini', model: cfg.model, data: parsed };
    };

    const runPromise = run();
    runPromise.catch(() => {});
    const result = await Promise.race([runPromise, timeoutPromise]);
    if (!result) {
      return {
        ok: false,
        provider: cfg.provider,
        model: cfg.model,
        reason: 'INCOMPLETE_RESPONSE',
        data: null,
      };
    }
    return result;
  } catch (err) {
    return {
      ok: false,
      provider: cfg.provider,
      model: cfg.model,
      reason: timedOut || err?.name === 'AbortError' || err?.message === 'TIMEOUT' ? 'TIMEOUT' : 'API_ERROR',
      error: err?.message || err?.name || 'Error',
      data: null,
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}
