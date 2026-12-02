import { describe, it, expect, vi } from "vitest";
import { tokenize, normalize, stem, splitSentences, highlight } from "./text";
import { chunkPages, splitPlainText } from "./chunk";
import { buildIndex, search, idf, adjacentPairs } from "./bm25";
import { removeRepeatedText } from "./clean";
import { buildSources, extractiveAnswer, parseCitations } from "./answer";
import { validateRequest, buildMessages, LIMITS } from "./prompt";
import { handle, rateLimited } from "../../netlify/functions/llm.mjs";
import { MANUAL } from "../samples/manual";
import { HAUSORDNUNG } from "../samples/hausordnung";

function indexSamples() {
  const chunks = [
    ...chunkPages(MANUAL.name, MANUAL.pages),
    ...chunkPages(HAUSORDNUNG.name, HAUSORDNUNG.pages),
  ];
  return buildIndex(chunks);
}

describe("text processing", () => {
  it("normalizes umlauts and sharp s", () => {
    expect(normalize("Größe Übergabe")).toBe("grosse ubergabe");
  });

  it("drops stopwords in English and German and stems words", () => {
    expect(tokenize("How long does the battery last?")).toEqual(["long", "battery", "last"]);
    expect(tokenize("Wann ist die Nachtruhe?")).toEqual(["wann", "nachtruh"]);
    expect(stem("cleaning")).toBe("clean");
    expect(stem("filters")).toBe(stem("filter"));
    expect(stem("minutes")).toBe(stem("minute"));
    expect(stem("Übergaben".toLowerCase())).toBe("übergab");
  });

  it("splits sentences without breaking numbers", () => {
    const s = splitSentences("The robot weighs 3.2 kg. It is 9.5 cm high! Done?");
    expect(s).toEqual(["The robot weighs 3.2 kg.", "It is 9.5 cm high!", "Done?"]);
  });

  it("marks words that match the query, including inflected forms", () => {
    const parts = highlight("Cleaning the filters weekly", tokenize("clean filter"));
    expect(parts.filter((p) => p.hit).map((p) => p.text)).toEqual(["Cleaning", "filters"]);
  });
});

describe("chunking", () => {
  it("keeps page numbers and overlaps chunks", () => {
    const words = Array.from({ length: 250 }, (_, i) => `w${i}`).join(" ");
    const chunks = chunkPages("doc", [{ page: 3, text: words }], { size: 100, overlap: 20 });
    expect(chunks.map((c) => c.start)).toEqual([0, 80, 160]);
    expect(chunks.every((c) => c.page === 3)).toBe(true);
    expect(chunks[1].text.startsWith("w80 ")).toBe(true);
    expect(chunks[2].text.endsWith("w249")).toBe(true);
  });

  it("splits plain text into pages at paragraph borders", () => {
    const text = Array.from({ length: 6 }, (_, i) => `Paragraph ${i} ` + "word ".repeat(100)).join("\n\n");
    const pages = splitPlainText(text, 250);
    expect(pages.length).toBe(3);
    expect(pages[0].page).toBe(1);
    expect(pages[1].text.startsWith("Paragraph 2")).toBe(true);
  });
});

describe("BM25 retrieval", () => {
  it("gives rare terms more weight than common ones", () => {
    const index = buildIndex(chunkPages("d", [
      { page: 1, text: "robot robot battery" },
      { page: 2, text: "robot filter" },
      { page: 3, text: "robot brush" },
    ]));
    expect(idf(index, "battery")).toBeGreaterThan(idf(index, "robot"));
  });

  it("finds the right page in the English manual", () => {
    const { results } = search(indexSamples(), "How long does the battery last in turbo mode?");
    expect(results[0].chunk.doc).toBe(MANUAL.name);
    expect(results[0].chunk.page).toBe(2);
  });

  it("finds the right page in the German house rules", () => {
    const { results } = search(indexSamples(), "Wie hoch ist die Kaution beim Auszug?");
    expect(results[0].chunk.doc).toBe(HAUSORDNUNG.name);
    expect(results[0].chunk.page).toBe(5);
  });

  it("returns nothing for a query without known words", () => {
    expect(search(indexSamples(), "xylophone quantum").results).toEqual([]);
  });
});

describe("answers and citations", () => {
  it("picks the sentence that answers the question", () => {
    const { results } = search(indexSamples(), "What does error E3 mean?");
    const sentences = extractiveAnswer("What does error E3 mean?", buildSources(results));
    expect(sentences[0].sentence).toContain("E3");
    expect(sentences[0].source).toBe(1);
  });

  it("limits the number and size of sources", () => {
    const index = indexSamples();
    const sources = buildSources(search(index, "robot battery filter brush dock", { k: 20 }).results);
    expect(sources.length).toBeLessThanOrEqual(LIMITS.sources);
    expect(sources.every((s) => s.text.length <= LIMITS.sourceChars)).toBe(true);
    expect(sources.map((s) => s.n)).toEqual(sources.map((_, i) => i + 1));
  });

  it("turns [n] markers into citations and ignores unknown numbers", () => {
    const parts = parseCitations("It lasts 120 minutes [1]. Turbo is louder [2, 9].", [{ n: 1 }, { n: 2 }]);
    expect(parts.filter((p) => p.type === "cite").map((p) => p.n)).toEqual([1, 2]);
    expect(parts.map((p) => p.text ?? "").join("")).toBe("It lasts 120 minutes . Turbo is louder .");
  });
});

describe("LLM request rules", () => {
  const sources = [{ n: 1, doc: "manual", page: 2, text: "A full battery lasts up to 120 minutes." }];

  it("accepts a valid request and rejects bad ones", () => {
    expect(validateRequest({ question: "How long?", sources })).toBeNull();
    expect(validateRequest({ question: "", sources })).toMatch(/missing/);
    expect(validateRequest({ question: "x".repeat(LIMITS.question + 1), sources })).toMatch(/too long/);
    expect(validateRequest({ question: "Hi", sources: [] })).toMatch(/No sources/);
    expect(validateRequest({ question: "Hi", sources: [{ n: 1, text: "x".repeat(LIMITS.sourceChars + 1) }] })).toMatch(/too long/);
  });

  it("puts numbered sources and the question into the prompt", () => {
    const messages = buildMessages("How long?", sources);
    expect(messages[0].role).toBe("system");
    expect(messages[0].content).toMatch(/square brackets/);
    expect(messages[1].content).toContain("[1] manual, page 2:");
    expect(messages[1].content).toContain("Question: How long?");
  });
});

describe("serverless function", () => {
  const body = { question: "How long does the battery last?", sources: [{ n: 1, doc: "m", page: 2, text: "Up to 120 minutes." }] };
  const post = (b) => new Request("https://x/.netlify/functions/llm", { method: "POST", body: JSON.stringify(b) });

  it("reports whether an LLM is configured", async () => {
    const off = await handle(new Request("https://x", { method: "GET" }), { env: {} });
    expect(await off.json()).toEqual({ enabled: false });
    const on = await handle(new Request("https://x", { method: "GET" }), { env: { GROQ_API_KEY: "k" } });
    expect(await on.json()).toEqual({ enabled: true });
  });

  it("refuses to work without a key", async () => {
    const res = await handle(post(body), { env: {}, ip: "a" });
    expect(res.status).toBe(503);
  });

  it("forwards a valid question and returns the answer", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ model: "m", choices: [{ message: { content: "Up to 120 minutes [1]." } }] }))
    );
    const res = await handle(post(body), { env: { GROQ_API_KEY: "secret" }, fetchImpl, ip: "b" });
    expect(res.status).toBe(200);
    expect((await res.json()).answer).toBe("Up to 120 minutes [1].");
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toContain("api.groq.com");
    expect(init.headers.authorization).toBe("Bearer secret");
    expect(JSON.parse(init.body).max_tokens).toBeLessThanOrEqual(400);
  });

  it("does not call the LLM for invalid input", async () => {
    const fetchImpl = vi.fn();
    const res = await handle(post({ question: "", sources: [] }), { env: { GROQ_API_KEY: "k" }, fetchImpl, ip: "c" });
    expect(res.status).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("limits each visitor to 20 questions per hour", () => {
    const now = 1_000_000;
    for (let i = 0; i < 20; i++) expect(rateLimited("d", now + i)).toBe(false);
    expect(rateLimited("d", now + 21)).toBe(true);
    expect(rateLimited("d", now + 61 * 60 * 1000)).toBe(false);
  });
});

function slideDeck() {
  const topics = [
    "Neural networks\nNeurons, weights and activation functions\nForward pass computes the output layer by layer",
    "Training\nGradient descent updates the weights\nThe learning rate controls the step size",
    "Overfitting\nThe model memorizes the training data\nRegularization and dropout reduce it",
    "Example: FNN as an External Contact Type Classifier\nGoal: Classify contact types: normal collision vs. clamping cases",
    "Evaluation\nMetrics on test data\nClassification e.g. contact type accuracy precision recall",
  ];
  const pages = [];
  for (let i = 1; i <= 30; i++) {
    const body =
      i === 30
        ? "Summary\nLearning types: supervised (labels), unsupervised (structure), reinforcement (rewards)\nData: collect, clean and normalize; split into training, validation and test sets"
        : topics[i % topics.length];
    pages.push({
      page: i,
      text: `Prof. Dr.-Ing. Jane Doe | Robot Learning Lecture | Seite ${i + 40}\nRobot Learning – Deep Learning Basics I\n${body}`,
    });
  }
  return pages;
}

describe("slide decks", () => {
  it("removes headers and footers that repeat on many pages", () => {
    const cleaned = removeRepeatedText(slideDeck());
    expect(cleaned[3].text).not.toMatch(/Jane Doe|Seite|Deep Learning Basics/);
    expect(cleaned[3].text).toMatch(/Training|Overfitting|Gradient|Example|Evaluation|Neural/);
    expect(cleaned[29].text).toMatch(/^Summary/);
  });

  it("keeps short documents untouched", () => {
    const pages = [{ page: 1, text: "Header\nA" }, { page: 2, text: "Header\nB" }];
    expect(removeRepeatedText(pages)).toEqual(pages);
  });

  it("splits slide lines and bullets into separate sentences", () => {
    expect(splitSentences("Summary\nLearning types: supervised, unsupervised ▪ Data is split into three sets")).toEqual([
      "Summary: Learning types: supervised, unsupervised",
      "Data is split into three sets",
    ]);
  });

  it("answers from the summary slide instead of the repeated header", () => {
    const pages = removeRepeatedText(slideDeck());
    const index = buildIndex(chunkPages("deck.pdf", pages));
    const query = "what are the learnings types";
    const { results } = search(index, query);
    expect(results[0].chunk.page).toBe(30);
    const sources = buildSources(results);
    const [best] = extractiveAnswer(query, sources, { weight: (t) => idf(index, t) });
    expect(best.sentence).toMatch(/supervised .*unsupervised .*reinforcement/);
  });

  it("rewards query words that stand next to each other", () => {
    expect(adjacentPairs(["learn", "typ", "supervis"], ["learn", "typ"])).toBe(1);
    expect(adjacentPairs(["learn", "a", "b", "c", "typ"], ["learn", "typ"])).toBe(0);
  });
});

