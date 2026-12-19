import { GoogleGenAI, Type } from '@google/genai';

const DEFAULT_MODEL = 'gemini-4-hydrogen';
const DEFAULT_LOCAL_MODEL = 'qwen3.5:27b';
const TIMEOUT_MS = 10_000;
const LOCAL_TIMEOUT_MS = 60_000;
const MAX_ODOMETER_KM = 2_000_000;

export const ODOMETER_PROMPT = [
  'You are an automotive dashboard OCR specialist. Read ONLY the vehicle total cumulative odometer reading (ODO, in whole km) from this image.',
  '',
  'Rules:',
  '1. Target value: total cumulative distance driven by the vehicle (ODO / 누적 주행거리 / 총 주행거리 / 적산거리 / TOTAL), in integer kilometers (km).',
  '2. Ignore all other numbers: current speed (km/h), remaining driving range / distance to empty (DTE / 주행가능 / 주행가능거리 / RANGE / fuel pump icon distance), trip meters (TRIP A / TRIP B / 구간거리, often shown with a decimal like 123.4 km), average or instant fuel economy (km/L, L/100km), clock time, outside temperature (°C/°F), RPM, gear indicators, and warning text.',
  '3. Work with any cluster style without assuming a fixed car model or screen location: digital LCD/OLED clusters, analog needle gauges, 7-segment LCDs, or mechanical drum odometers, including tilted, dimly lit, slightly blurry, or glare-affected photos.',
  '4. Selection priority:',
  '   - If an explicit label (ODO, TOTAL, 총 주행거리, 적산거리) is present, read the number next to or beneath it.',
  '   - If no ODO label is shown, choose the largest whole-number (no decimal point) cumulative km reading that is not TRIP A/B and not remaining range (DTE).',
  '5. Formatting: remove thousand separators (commas or spaces, e.g. "25,086 km" -> 25086) and return an integer. For mechanical drum odometers with a distinct tenths digit (0.1 km), omit the tenths digit and return only whole km.',
  '6. Accuracy first: inspect every digit carefully (distinguish 0/8, 1/7, 3/8, 5/6, 6/8/9). If the odometer is hidden, cropped out, too blurry/glared to read with certainty, or the photo is not a dashboard, do NOT guess: return odometer_km as null with low confidence.',
].join('\n');

export const ODOMETER_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    odometer_km: {
      type: Type.INTEGER,
      nullable: true,
      description: 'Total cumulative odometer reading in whole kilometers (km), or null if unreadable or uncertain.',
    },
    confidence: {
      type: Type.NUMBER,
      minimum: 0,
      maximum: 1,
      description: 'Confidence score from 0.0 to 1.0 for the extracted odometer reading.',
    },
  },
  required: ['odometer_km', 'confidence'],
  propertyOrdering: ['odometer_km', 'confidence'],
};

const LOCAL_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    odometer_km: { type: ['integer', 'null'] },
    confidence: { type: 'number' },
  },
  required: ['odometer_km', 'confidence'],
  additionalProperties: false,
};

let cachedClient = null;
let cachedApiKey = null;
let lastOcrError = null;

function getClient(apiKey) {
  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new GoogleGenAI({ apiKey });
    cachedApiKey = apiKey;
  }
  return cachedClient;
}

function sanitizeErrorMessage(err, apiKey) {
  const raw = typeof err?.message === 'string' && err.message.trim()
    ? err.message
    : String(err ?? 'Unknown error');
  let safe = raw.replace(/([?&]key=)[^&\s"']+/gi, '$1[REDACTED]');
  if (apiKey) {
    safe = safe.split(apiKey).join('[REDACTED]');
  }
  return safe;
}

export function getLastOcrError() {
  return lastOcrError;
}

export function parseOdometerResponse(text) {
  if (typeof text !== 'string' || !text.trim()) return null;
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object') return null;

  const { odometer_km: km, confidence } = parsed;
  if (typeof km !== 'number' || !Number.isInteger(km)) return null;
  if (km <= 0 || km >= MAX_ODOMETER_KM) return null;

  if (typeof confidence !== 'number' || !Number.isFinite(confidence)) return null;
  const clampedConfidence = Math.min(1, Math.max(0, confidence));

  return {
    km,
    confidence: Math.round(clampedConfidence * 1000) / 1000,
  };
}

async function readWithGemini(buffer, safeMimeType) {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) return null;

  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    const ai = getClient(apiKey);
    const base64Data = Buffer.from(buffer).toString('base64');

    const response = await ai.models.generateContent({
      model,
      contents: [
        {
          inlineData: {
            mimeType: safeMimeType,
            data: base64Data,
          },
        },
        { text: ODOMETER_PROMPT },
      ],
      config: {
        temperature: 0,
        responseMimeType: 'application/json',
        responseSchema: ODOMETER_RESPONSE_SCHEMA,
        abortSignal: controller.signal,
        httpOptions: { timeout: TIMEOUT_MS },
      },
    });

    return parseOdometerResponse(response?.text);
  } catch (err) {
    lastOcrError = sanitizeErrorMessage(err, apiKey);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function readWithLocal(buffer, safeMimeType) {
  const baseUrl = process.env.LLM_BASE_URL?.trim();
  const apiKey = process.env.LLM_KEY?.trim();
  if (!baseUrl || !apiKey) {
    lastOcrError = 'Missing LLM_BASE_URL or LLM_KEY';
    return null;
  }

  const model = process.env.LLM_MODEL?.trim() || DEFAULT_LOCAL_MODEL;
  const endpoint = `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
  const base64Data = Buffer.from(buffer).toString('base64');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), LOCAL_TIMEOUT_MS);

  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: ODOMETER_PROMPT },
              {
                type: 'image_url',
                image_url: { url: `data:${safeMimeType};base64,${base64Data}` },
              },
            ],
          },
        ],
        temperature: 0,
        reasoning_effort: 'none',
        response_format: {
          type: 'json_schema',
          json_schema: {
            name: 'odometer',
            strict: true,
            schema: LOCAL_RESPONSE_SCHEMA,
          },
        },
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => '');
      const reason = errBody.trim().slice(0, 120) || response.statusText || 'Request failed';
      lastOcrError = sanitizeErrorMessage(`HTTP ${response.status}: ${reason}`, apiKey);
      return null;
    }

    let payload;
    try {
      payload = await response.json();
    } catch (err) {
      lastOcrError = sanitizeErrorMessage(`Invalid JSON response: ${err?.message || 'parse error'}`, apiKey);
      return null;
    }

    const content = payload?.choices?.[0]?.message?.content;
    if (typeof content !== 'string') {
      lastOcrError = 'Missing message content in local LLM response';
      return null;
    }

    const parsed = parseOdometerResponse(content);
    if (!parsed) {
      try {
        const obj = JSON.parse(content);
        if (!obj || typeof obj !== 'object' || obj.odometer_km !== null) {
          lastOcrError = 'Invalid odometer format in local LLM response';
        }
      } catch {
        lastOcrError = sanitizeErrorMessage('Invalid JSON content in local LLM response', apiKey);
      }
    }
    return parsed;
  } catch (err) {
    lastOcrError = sanitizeErrorMessage(err, apiKey);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// 성공: { km: number, confidence: number } / 실패·키 없음: null
export async function readOdometer(buffer, mimeType) {
  lastOcrError = null;

  const provider = process.env.AI_PROVIDER?.trim() || 'gemini';
  if (provider !== 'gemini' && provider !== 'local') {
    lastOcrError = `Unsupported AI_PROVIDER: ${provider}`;
    return null;
  }

  if (!buffer || !(buffer instanceof Uint8Array) || buffer.length === 0) return null;

  const safeMimeType = typeof mimeType === 'string' && mimeType.startsWith('image/')
    ? mimeType
    : 'image/jpeg';

  if (provider === 'local') {
    return readWithLocal(buffer, safeMimeType);
  }
  return readWithGemini(buffer, safeMimeType);
}
