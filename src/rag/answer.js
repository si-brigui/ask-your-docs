import { tokenize, splitSentences } from "./text";

export const MAX_SOURCES = 5;
export const MAX_SOURCE_CHARS = 1200;

export function buildSources(results) {
  return results.slice(0, MAX_SOURCES).map((r, i) => ({
    n: i + 1,
    doc: r.chunk.doc,
    page: r.chunk.page,
    text: r.chunk.text.slice(0, MAX_SOURCE_CHARS),
    score: r.score,
  }));
}

export function extractiveAnswer(query, sources, maxSentences = 3) {
  const terms = new Set(tokenize(query));
  if (terms.size === 0) return [];
  const candidates = [];
  sources.forEach((source, rank) => {
    splitSentences(source.text).forEach((sentence, position) => {
      const tokens = new Set(tokenize(sentence));
      let overlap = 0;
      for (const t of terms) if (tokens.has(t)) overlap += 1;
      if (overlap === 0) return;
      const score = overlap / terms.size + 0.15 / (rank + 1) - position * 0.001;
      candidates.push({ sentence, source: source.n, score });
    });
  });
  candidates.sort((a, b) => b.score - a.score);
  const seen = new Set();
  const picked = [];
  for (const c of candidates) {
    if (seen.has(c.sentence)) continue;
    seen.add(c.sentence);
    picked.push(c);
    if (picked.length === maxSentences) break;
  }
  return picked;
}

export function parseCitations(text, sources) {
  const valid = new Set(sources.map((s) => s.n));
  const parts = [];
  const re = /\[(\d+(?:\s*,\s*\d+)*)\]/g;
  let last = 0;
  let match;
  while ((match = re.exec(text))) {
    if (match.index > last) parts.push({ type: "text", text: text.slice(last, match.index) });
    for (const n of match[1].split(",").map((x) => Number(x.trim()))) {
      if (valid.has(n)) parts.push({ type: "cite", n });
    }
    last = match.index + match[0].length;
  }
  if (last < text.length) parts.push({ type: "text", text: text.slice(last) });
  return parts;
}
