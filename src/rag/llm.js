const ENDPOINT = "/.netlify/functions/llm";

export async function llmAvailable() {
  try {
    const res = await fetch(ENDPOINT, { method: "GET" });
    if (!res.ok) return false;
    const data = await res.json();
    return Boolean(data.enabled);
  } catch {
    return false;
  }
}

export async function askLlm(question, sources) {
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      question,
      sources: sources.map(({ n, doc, page, text }) => ({ n, doc, page, text })),
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "The LLM is not available right now.");
  return data;
}
