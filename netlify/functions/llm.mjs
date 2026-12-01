import { validateRequest, buildMessages } from "../../src/rag/prompt.js";

const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 20;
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

function json(status, data) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export async function handle(req, { env = process.env, fetchImpl = fetch, ip = "unknown" } = {}) {
  const key = env.GROQ_API_KEY;
  if (req.method === "GET") return json(200, { enabled: Boolean(key) });
  if (req.method !== "POST") return json(405, { error: "Method not allowed." });
  if (!key) return json(503, { error: "No LLM is configured." });
  if (rateLimited(ip)) return json(429, { error: "Too many questions. Please try again later." });

  let body;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: "Invalid JSON." });
  }
  const problem = validateRequest(body);
  if (problem) return json(400, { error: problem });

  const response = await fetchImpl("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
    body: JSON.stringify({
      model: env.GROQ_MODEL || "llama-3.1-8b-instant",
      messages: buildMessages(body.question, body.sources),
      temperature: 0.1,
      max_tokens: 400,
    }),
  });
  if (!response.ok) {
    const status = response.status === 429 ? 429 : 502;
    return json(status, { error: status === 429 ? "The free LLM quota is used up for now." : "The LLM did not answer." });
  }
  const data = await response.json();
  const answer = data?.choices?.[0]?.message?.content?.trim();
  if (!answer) return json(502, { error: "The LLM returned an empty answer." });
  return json(200, { answer, model: data.model });
}

export default async (req, context) => handle(req, { ip: context?.ip ?? "unknown" });
