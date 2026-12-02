export function chunkPages(docName, pages, { size = 120, overlap = 30 } = {}) {
  const chunks = [];
  const step = Math.max(1, size - overlap);
  for (const { page, text } of pages) {
    const words = text
      .split("\n")
      .map((line) => line.trim().split(/\s+/).filter(Boolean))
      .filter((ws) => ws.length)
      .flatMap((ws) => ws.map((w, i) => (i === ws.length - 1 ? `${w}\n` : w)));
    if (words.length === 0) continue;
    for (let start = 0; start < words.length; start += step) {
      const slice = words.slice(start, start + size);
      chunks.push({
        id: `${docName}#${page}#${start}`,
        doc: docName,
        page,
        start,
        text: slice.join(" ").replace(/\n /g, "\n").trim(),
      });
      if (start + size >= words.length) break;
    }
  }
  return chunks;
}

export function splitPlainText(text, wordsPerPage = 350) {
  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  const pages = [];
  let current = [];
  let count = 0;
  for (const p of paragraphs) {
    const n = p.split(/\s+/).length;
    if (count + n > wordsPerPage && current.length) {
      pages.push(current.join("\n\n"));
      current = [];
      count = 0;
    }
    current.push(p);
    count += n;
  }
  if (current.length) pages.push(current.join("\n\n"));
  return pages.map((t, i) => ({ page: i + 1, text: t }));
}
