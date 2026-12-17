// Free-tier AI provider layer for GuruNear: Google Gemini and/or Groq.
// No extra npm dependencies (uses Node 20's built-in fetch).
// Keys live ONLY in Render environment variables, never in browser code.
//
// Env vars:
//   AI_PROVIDER      "gemini" | "groq" (optional; default = whichever key exists, Gemini first)
//   GEMINI_API_KEY   from https://aistudio.google.com/apikey
//   GROQ_API_KEY     from https://console.groq.com/keys
//   GEMINI_MODEL     pick a model marked "Free of charge" on Google's pricing page
//   GROQ_MODEL       pick a current model from Groq's models page
//   GEMINI_THINKING_BUDGET  optional; e.g. 0 to switch thinking off on models that allow it
//   AI_TIMEOUT_MS    optional, default 25000

const DEFAULT_MODELS = {
  gemini: 'gemini-3.5-flash-lite',
};

const hasKey = {
  gemini: () => Boolean(process.env.GEMINI_API_KEY),
  groq: () => Boolean(process.env.GROQ_API_KEY && process.env.GROQ_MODEL),
};

function providerOrder() {
  const preferred = (process.env.AI_PROVIDER || '').toLowerCase();
  const all = ['gemini', 'groq'].filter((p) => hasKey[p]());
  if (preferred && all.includes(preferred)) {
    return [preferred, ...all.filter((p) => p !== preferred)]; // other one = fallback
  }
  return all;
}

export function isAiEnabled() {
  return providerOrder().length > 0;
}

export function aiStatus() {
  const order = providerOrder();
  return {
    enabled: order.length > 0,
    provider: order[0] || null,
    fallback: order[1] || null,
    message: order.length
      ? 'AI is enabled.'
      : process.env.GROQ_API_KEY && !process.env.GROQ_MODEL
        ? 'AI is disabled: set GROQ_MODEL to a model available on your free Groq plan.'
        : 'AI is disabled: the site owner has not configured GEMINI_API_KEY or GROQ_API_KEY.',
  };
}

export class AiError extends Error {
  constructor(message, { status = 502, code = 'AI_ERROR', retryable = false } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryable = retryable;
  }
}

async function postJson(url, headers, body) {
  const timeoutMs = Number(process.env.AI_TIMEOUT_MS) || 25000;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = { raw: text }; }
    if (!res.ok) {
      const rateLimited = res.status === 429;
      const badKey = res.status === 401 || res.status === 403;
      throw new AiError(
        rateLimited
          ? 'The free AI quota is used up right now. Please try again in a minute.'
          : badKey
            ? 'The AI provider rejected the server key. Check GEMINI_API_KEY / GROQ_API_KEY and the model name.'
            : `AI provider returned HTTP ${res.status}.`,
        { status: rateLimited ? 429 : 502, code: rateLimited ? 'AI_RATE_LIMITED' : 'AI_UPSTREAM',
          retryable: rateLimited || res.status >= 500 }
      );
    }
    return data;
  } catch (err) {
    if (err instanceof AiError) throw err;
    if (err.name === 'AbortError') {
      throw new AiError('AI request timed out.', { status: 504, code: 'AI_TIMEOUT', retryable: true });
    }
    throw new AiError('Could not reach the AI provider.', { code: 'AI_NETWORK', retryable: true });
  } finally {
    clearTimeout(timer);
  }
}

function toTurns({ messages, prompt }) {
  const turns = Array.isArray(messages) && messages.length ? messages : [{ role: 'user', content: prompt }];
  return turns.map((m) => ({ role: m.role === 'assistant' ? 'assistant' : 'user', content: String(m.content) }));
}

async function callGemini({ system, messages, prompt, json, maxTokens, temperature }) {
  const model = process.env.GEMINI_MODEL || DEFAULT_MODELS.gemini;
  const data = await postJson(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
    { 'x-goog-api-key': process.env.GEMINI_API_KEY },
    {
      ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
      contents: toTurns({ messages, prompt }).map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      })),
      generationConfig: {
        temperature,
        // Gemini "thinking" tokens count toward this limit, so leave headroom or JSON gets cut off.
        maxOutputTokens: maxTokens + 2048,
        ...(json ? { responseMimeType: 'application/json' } : {}),
        ...(process.env.GEMINI_THINKING_BUDGET !== undefined && process.env.GEMINI_THINKING_BUDGET !== ''
          ? { thinkingConfig: { thinkingBudget: Number(process.env.GEMINI_THINKING_BUDGET) } }
          : {}),
      },
    }
  );
  const candidate = data?.candidates?.[0];
  const text = candidate?.content?.parts?.map((p) => p.text || '').join('') || '';
  if (candidate?.finishReason === 'MAX_TOKENS' && json) {
    throw new AiError('The AI answer was cut off. Please try again.', { code: 'AI_TRUNCATED', retryable: true });
  }
  if (!text) throw new AiError('AI returned an empty answer.', { code: 'AI_EMPTY', retryable: true });
  return text;
}

async function callGroq({ system, messages, prompt, json, maxTokens, temperature }) {
  const model = process.env.GROQ_MODEL;
  const data = await postJson(
    'https://api.groq.com/openai/v1/chat/completions',
    { Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
    {
      model,
      temperature,
      max_tokens: maxTokens,
      messages: [
        ...(system ? [{ role: 'system', content: system }] : []),
        ...toTurns({ messages, prompt }),
      ],
      ...(json ? { response_format: { type: 'json_object' } } : {}),
    }
  );
  const text = data?.choices?.[0]?.message?.content || '';
  if (!text) throw new AiError('AI returned an empty answer.', { code: 'AI_EMPTY', retryable: true });
  return text;
}

const CALLERS = { gemini: callGemini, groq: callGroq };

/**
 * generateText({ system, prompt, json, maxTokens, temperature })
 * Returns a string. With json:true the model is asked for JSON; use generateJson() to parse.
 * Tries the preferred provider, then falls back to the other one if configured.
 */
export async function generateText({ system = '', prompt, messages, json = false, maxTokens = 1500, temperature = 0.4 }) {
  const order = providerOrder();
  if (!order.length) throw new AiError(aiStatus().message, { status: 503, code: 'AI_DISABLED' });
  const hasMessages = Array.isArray(messages) && messages.length > 0;
  if (!hasMessages && (!prompt || typeof prompt !== 'string')) throw new AiError('Missing prompt.', { status: 400, code: 'AI_BAD_INPUT' });

  let lastErr;
  for (const name of order) {
    try {
      return await CALLERS[name]({ system, messages, prompt, json, maxTokens, temperature });
    } catch (err) {
      lastErr = err;
      if (!(err instanceof AiError) || !err.retryable) throw err; // don't fall back on config errors
    }
  }
  throw lastErr;
}

export async function generateJson(opts) {
  const raw = await generateText({ ...opts, json: true });
  const cleaned = raw.replace(/^\s*```(?:json)?/i, '').replace(/```\s*$/i, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    throw new AiError('AI returned invalid JSON. Please try again.', { code: 'AI_BAD_JSON', retryable: false });
  }
}
