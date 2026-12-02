import { tokenize } from "./text";

export function buildIndex(chunks) {
  const docs = chunks.map((c) => tokenize(c.text));
  const df = new Map();
  let total = 0;
  for (const tokens of docs) {
    total += tokens.length;
    for (const t of new Set(tokens)) df.set(t, (df.get(t) ?? 0) + 1);
  }
  const tf = docs.map((tokens) => {
    const m = new Map();
    for (const t of tokens) m.set(t, (m.get(t) ?? 0) + 1);
    return m;
  });
  return {
    chunks,
    tokens: docs,
    tf,
    lengths: docs.map((d) => d.length),
    df,
    n: docs.length,
    avgLength: docs.length ? total / docs.length : 0,
  };
}

export function idf(index, term) {
  const df = index.df.get(term) ?? 0;
  return Math.log(1 + (index.n - df + 0.5) / (df + 0.5));
}

export function adjacentPairs(tokens, terms, window = 2) {
  if (terms.length < 2) return 0;
  const positions = new Map();
  tokens.forEach((t, i) => {
    if (!positions.has(t)) positions.set(t, []);
    positions.get(t).push(i);
  });
  let found = 0;
  for (let k = 0; k + 1 < terms.length; k++) {
    const a = positions.get(terms[k]);
    const b = positions.get(terms[k + 1]);
    if (a && b && a.some((i) => b.some((j) => j > i && j - i <= window))) found += 1;
  }
  return found / (terms.length - 1);
}

export function search(index, query, { k = 5, k1 = 1.5, b = 0.75 } = {}) {
  const terms = [...new Set(tokenize(query))];
  if (terms.length === 0 || index.n === 0) return { terms, results: [] };
  const scored = [];
  for (let i = 0; i < index.n; i++) {
    const tf = index.tf[i];
    let score = 0;
    const matched = [];
    for (const term of terms) {
      const f = tf.get(term);
      if (!f) continue;
      matched.push(term);
      const norm = 1 - b + b * (index.lengths[i] / index.avgLength);
      score += idf(index, term) * ((f * (k1 + 1)) / (f + k1 * norm));
    }
    if (score > 0) score *= 1 + 0.6 * adjacentPairs(index.tokens[i], terms);
    if (score > 0) scored.push({ chunk: index.chunks[i], score, matched });
  }
  scored.sort((a, b2) => b2.score - a.score);
  return { terms, results: scored.slice(0, k) };
}
