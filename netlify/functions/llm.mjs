import { validateRequest, buildMessages } from "../../src/rag/prompt.js";

const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 20;
const DEFAULT_MONTHLY_LIMIT = 3000;
const MAX_TOKENS = 400;
const hits = new Map();

export function rateLimited(ip, now = Date.now()) {
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_WINDOW) {
    hits.set(ip, recent);
    return true;
  }
  recent.push(now);
  hits.set(ip, recent);
  return false;
}

export function providerConfig(env) {
  if (env.LLM_API_KEY) {
    return {
      key: env.LLM_API_KEY,
      url: (env.LLM_BASE_URL || "https://openrouter.ai/api/v1").replace(/\/+$/, ""),
      model: env.LLM_MODEL || "meta-llama/llama-3.3-70b-instruct",
    };
  }
  if (env.GROQ_API_KEY) {
    return {
      key: env.GROQ_API_KEY,
      url: "https://api.groq.com/openai/v1",
      model: env.GROQ_MODEL || "llama-3.1-8b-instant",
    };
  }
  return null;
}

export function monthlyLimit(env) {
  const n = Number(env.LLM_MONTHLY_LIMIT);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : DEFAULT_MONTHLY_LIMIT;
}

export function monthKey(now = new Date()) {
  return `usage-${now.toISOString().slice(0, 7)}`;
}

export function memoryUsage() {
  const counts = new Map();
  return {
    async get(key) {
      return counts.get(key) ?? 0;
    },
    async set(key, value) {
      counts.set(key, value);
    },
  };
}

const fallbackUsage = memoryUsage();

async function blobUsage() {
  try {
    const { getStore } = await import("@netlify/blobs");
    const store = getStore("llm-usage");
    return {
      async get(key) {
        return Number((await store.get(key)) ?? 0);
      },
      async set(key, value) {
        await store.set(key, String(value));
      },
    };
  } catch {
    return fallbackUsage;
  }
}

export async function reserveMonthly(usage, limit, now = new Date()) {
  const key = monthKey(now);
  const used = await usage.get(key);
  if (used >= limit) return false;
  await usage.set(key, used + 1);
  return true;
}

function json(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export async function handle(req, { env = process.env, fetchImpl = fetch, ip = "unknown", usage } = {}) {
  const provider = providerConfig(env);
  if (req.method === "GET") return json(200, { enabled: Boolean(provider) });
  if (req.method !== "POST") return json(405, { error: "Method not allowed." });
  if (!provider) return json(503, { error: "No LLM is configured." });
  if (rateLimited(ip)) return json(429, { error: "Too many questions. Please try again later." });

  let body;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Invalid JSON." });
  }
  const problem = validateRequest(body);
  if (problem) return json(400, { error: problem });

  const store = usage ?? (await blobUsage());
  if (!(await reserveMonthly(store, monthlyLimit(env)))) {
    return json(429, { error: "The monthly AI budget of this demo is used up. It resets on the 1st." });
  }

  let response;
  try {
    response = await fetchImpl(`${provider.url}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${provider.key}` },
      body: JSON.stringify({
        model: provider.model,
        messages: buildMessages(body.question, body.sources),
        temperature: 0.1,
        max_tokens: MAX_TOKENS,
      }),
    });
  } catch {
    return json(502, { error: "The LLM could not be reached." });
  }
  if (!response.ok) {
    if (response.status === 402) return json(503, { error: "The AI budget of this demo is used up." });
    const status = response.status === 429 ? 429 : 502;
    return json(status, { error: status === 429 ? "The LLM is busy right now. Please try again later." : "The LLM did not answer." });
  }
  const data = await response.json();
  const answer = data?.choices?.[0]?.message?.content?.trim();
  if (!answer) return json(502, { error: "The LLM returned an empty answer." });
  return json(200, { answer, model: data.model ?? provider.model });
}

export default async (req, context) => handle(req, { ip: context?.ip ?? "unknown" });
