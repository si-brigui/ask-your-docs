export const LIMITS = {
  question: 500,
  sources: 5,
  sourceChars: 1200,
};

export const SYSTEM_PROMPT = [
  "You answer questions using only the numbered sources you are given.",
  "Cite every claim with the number of its source in square brackets, like [1] or [2][3].",
  "Use what the sources say even when they answer the question only in part, for example through a list, a table or examples, and say what is missing.",
  "Only if none of the sources is related to the question, say that the documents do not answer it. Never add facts that are not in the sources.",
  "Answer in the language of the question. Keep the answer short: at most five sentences.",
].join(" ");

export function validateRequest(body) {
  if (!body || typeof body !== "object") return "Invalid request.";
  const { question, sources } = body;
  if (typeof question !== "string" || question.trim().length === 0) return "The question is missing.";
  if (question.length > LIMITS.question) return "The question is too long.";
  if (!Array.isArray(sources) || sources.length === 0) return "No sources were sent.";
  if (sources.length > LIMITS.sources) return "Too many sources.";
  for (const s of sources) {
    if (!s || typeof s.text !== "string" || typeof s.n !== "number") return "Invalid source.";
    if (s.text.length > LIMITS.sourceChars) return "A source is too long.";
  }
  return null;
}

export function buildMessages(question, sources) {
  const context = sources
    .map((s) => `[${s.n}] ${String(s.doc ?? "document").slice(0, 120)}, page ${s.page ?? "?"}:\n${s.text}`)
    .join("\n\n");
  return [
    { role: "system", content: SYSTEM_PROMPT },
    { role: "user", content: `Sources:\n\n${context}\n\nQuestion: ${question.trim()}` },
  ];
}
