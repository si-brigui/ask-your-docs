import { tokenize, splitSentences } from "./text";
import { adjacentPairs } from "./bm25";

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

export const MAX_SENTENCE_CHARS = 320;

function trimSentence(sentence) {
  if (sentence.length <= MAX_SENTENCE_CHARS) return sentence;
  const cut = sentence.slice(0, MAX_SENTENCE_CHARS);
  return `${cut.slice(0, cut.lastIndexOf(" ")).trim()} …`;
}

export function extractiveAnswer(query, sources, { maxSentences = 3, weight = () => 1 } = {}) {
  const ordered = [...new Set(tokenize(query))];
  if (ordered.length === 0) return [];
  const weights = new Map(ordered.map((t) => [t, Math.max(0.05, weight(t))]));
  const total = [...weights.values()].reduce((a, b) => a + b, 0);
  const candidates = [];
  sources.forEach((source, rank) => {
    splitSentences(source.text).forEach((sentence, position) => {
      const tokens = tokenize(sentence);
      const present = new Set(tokens);
      let covered = 0;
      for (const t of ordered) if (present.has(t)) covered += weights.get(t);
      if (covered === 0) return;
      const length = tokens.length;
      const score =
        covered / total +
        0.35 * adjacentPairs(tokens, ordered) +
        0.12 / (rank + 1) -
        0.004 * Math.max(0, length - 35) -
        (length < 3 ? 0.2 : 0) -
        position * 0.001;
      candidates.push({ sentence: trimSentence(sentence), source: source.n, score });
    });
  });
  candidates.sort((a, b) => b.score - a.score);
  const seen = new Set();
  const picked = [];
  const floor = candidates.length ? candidates[0].score * 0.6 : 0;
  for (const c of candidates) {
    if (c.score < floor) break;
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
