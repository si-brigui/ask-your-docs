import { normalize } from "./text";

const lineKey = (line) => normalize(line).replace(/\d+/g, "#").replace(/[^a-z#]+/g, " ").trim();

function words(line) {
  return line.split(/\s+/).filter(Boolean);
}

function gramKeys(ws, n) {
  const keys = [];
  for (let i = 0; i + n <= ws.length; i++) keys.push(lineKey(ws.slice(i, i + n).join(" ")));
  return keys;
}

export function removeRepeatedText(pages, { share = 0.3, minPages = 4, n = 4 } = {}) {
  if (pages.length < minPages) return pages;
  const limit = Math.max(minPages - 1, Math.ceil(pages.length * share));
  const lineCount = new Map();
  const gramCount = new Map();
  for (const p of pages) {
    const lines = p.text.split("\n");
    const seenLines = new Set(lines.map(lineKey).filter(Boolean));
    const seenGrams = new Set(lines.flatMap((l) => gramKeys(words(l), n)).filter(Boolean));
    for (const k of seenLines) lineCount.set(k, (lineCount.get(k) ?? 0) + 1);
    for (const k of seenGrams) gramCount.set(k, (gramCount.get(k) ?? 0) + 1);
  }
  const repeatedLine = (l) => (lineCount.get(lineKey(l)) ?? 0) >= limit;
  const repeatedGram = (k) => (gramCount.get(k) ?? 0) >= limit;

  return pages.map((p) => {
    const kept = [];
    for (const line of p.text.split("\n")) {
      if (!lineKey(line) || repeatedLine(line)) continue;
      const ws = words(line);
      const drop = new Array(ws.length).fill(false);
      gramKeys(ws, n).forEach((k, i) => {
        if (repeatedGram(k)) for (let j = i; j < i + n; j++) drop[j] = true;
      });
      const rest = ws
        .filter((_, i) => !drop[i])
        .join(" ")
        .replace(/^[\s|·•▪–—-]+|[\s|·•▪–—-]+$/g, "")
        .trim();
      if (rest && !/^[\d\s|/.-]*$/.test(rest)) kept.push(rest);
    }
    return { ...p, text: kept.join("\n") };
  });
}
