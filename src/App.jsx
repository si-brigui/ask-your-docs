import { useEffect, useMemo, useRef, useState } from "react";
import { chunkPages, splitPlainText } from "./rag/chunk";
import { buildIndex, search, idf } from "./rag/bm25";
import { removeRepeatedText } from "./rag/clean";
import { buildSources, extractiveAnswer, parseCitations } from "./rag/answer";
import { highlight } from "./rag/text";
import { llmAvailable, askLlm } from "./rag/llm";
import { MANUAL } from "./samples/manual";
import { HAUSORDNUNG } from "./samples/hausordnung";
import "./App.css";

const SAMPLE_QUESTIONS = [
  "How long does the battery last in turbo mode?",
  "What does error E3 mean?",
  "How often should I replace the filter?",
  "Wann ist Nachtruhe?",
  "Wie hoch ist die Kaution und wann bekomme ich sie zurück?",
];

const MAX_FILE_MB = 25;

function makeDoc(name, pages, kind) {
  return { name, pages, kind, chunks: chunkPages(name, removeRepeatedText(pages)) };
}

async function readFile(file) {
  if (file.size > MAX_FILE_MB * 1024 * 1024) throw new Error(`${file.name} is larger than ${MAX_FILE_MB} MB.`);
  const lower = file.name.toLowerCase();
  if (lower.endsWith(".pdf")) {
    const { readPdf } = await import("./rag/pdf");
    const pages = await readPdf(file);
    if (!pages.some((p) => p.text.length > 20)) {
      throw new Error(`${file.name} has no selectable text. It is probably a scanned PDF.`);
    }
    return makeDoc(file.name, pages, "PDF");
  }
  if (lower.endsWith(".txt") || lower.endsWith(".md")) {
    return makeDoc(file.name, splitPlainText(await file.text()), "Text");
  }
  throw new Error(`${file.name}: only PDF, TXT and MD files are supported.`);
}

function Highlighted({ text, terms }) {
  return highlight(text, terms).map((p, i) => (p.hit ? <mark key={i}>{p.text}</mark> : <span key={i}>{p.text}</span>));
}

function CiteChip({ n, onSelect }) {
  return (
    <button type="button" className="cite" onClick={() => onSelect(n)} aria-label={`Show source ${n}`}>
      {n}
    </button>
  );
}

export default function App() {
  const [docs, setDocs] = useState([]);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState([]);
  const [llmOn, setLlmOn] = useState(null);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState(null);
  const [asking, setAsking] = useState(false);
  const [selected, setSelected] = useState(null);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef(null);
  const sourceRefs = useRef({});

  useEffect(() => {
    llmAvailable().then(setLlmOn);
  }, []);

  const index = useMemo(() => buildIndex(docs.flatMap((d) => d.chunks)), [docs]);
  const hasSamples = docs.some((d) => d.kind === "Sample");

  const addFiles = async (files) => {
    if (!files?.length) return;
    setBusy(true);
    const problems = [];
    const added = [];
    for (const file of files) {
      try {
        added.push(await readFile(file));
      } catch (e) {
        problems.push(e.message);
      }
    }
    setDocs((prev) => [...prev.filter((d) => !added.some((a) => a.name === d.name)), ...added]);
    setErrors(problems);
    setBusy(false);
  };

  const loadSamples = () => {
    setDocs((prev) => [
      ...prev.filter((d) => d.kind !== "Sample"),
      makeDoc(MANUAL.name, MANUAL.pages, "Sample"),
      makeDoc(HAUSORDNUNG.name, HAUSORDNUNG.pages, "Sample"),
    ]);
    setErrors([]);
  };

  const removeDoc = (name) => {
    setDocs((prev) => prev.filter((d) => d.name !== name));
    setAnswer(null);
  };

  const selectSource = (n) => {
    setSelected(n);
    sourceRefs.current[n]?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  const ask = async (q = question) => {
    const text = q.trim();
    if (!text || docs.length === 0) return;
    setQuestion(text);
    setAsking(true);
    setSelected(null);
    const { terms, results } = search(index, text, { k: 5 });
    const sources = buildSources(results);
    const weight = (t) => idf(index, t);
    if (sources.length === 0) {
      setAnswer({ question: text, terms, sources, mode: "none" });
      setAsking(false);
      return;
    }
    if (llmOn) {
      try {
        const data = await askLlm(text, sources);
        setAnswer({ question: text, terms, sources, mode: "llm", parts: parseCitations(data.answer, sources), model: data.model });
        setAsking(false);
        return;
      } catch (e) {
        setAnswer({ question: text, terms, sources, mode: "extractive", sentences: extractiveAnswer(text, sources, { weight }), notice: e.message });
        setAsking(false);
        return;
      }
    }
    setAnswer({ question: text, terms, sources, mode: "extractive", sentences: extractiveAnswer(text, sources, { weight }) });
    setAsking(false);
  };

  const totalPages = docs.reduce((s, d) => s + d.pages.length, 0);

  return (
    <div className="app">
      <header className="top">
        <div>
          <h1>Ask your docs</h1>
          <p>
            Drop in PDFs or text files and ask questions about them. Every answer
            points to the page it comes from, so you can check it yourself.
          </p>
        </div>
        <a className="top__link" href="https://mohamed-radhi-brigui-portfolio.netlify.app" target="_blank" rel="noreferrer">
          by Mohamed Radhi Brigui ↗
        </a>
      </header>

      <main className="layout">
        <aside className="panel docs">
          <h2>Your documents</h2>
          <div
            className={`drop ${dragging ? "is-over" : ""}`}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              addFiles([...e.dataTransfer.files]);
            }}
          >
            <p>Drag PDF, TXT or MD files here</p>
            <button type="button" className="btn" onClick={() => fileInput.current?.click()} disabled={busy}>
              {busy ? "Reading…" : "Choose files"}
            </button>
            <input
              ref={fileInput}
              type="file"
              accept=".pdf,.txt,.md"
              multiple
              hidden
              onChange={(e) => {
                addFiles([...e.target.files]);
                e.target.value = "";
              }}
            />
          </div>
          <button type="button" className="btn btn--ghost" onClick={loadSamples}>
            Try the sample documents
          </button>

          {errors.length ? (
            <ul className="errors" role="alert">
              {errors.map((e) => (
                <li key={e}>{e}</li>
              ))}
            </ul>
          ) : null}

          {docs.length ? (
            <ul className="doclist">
              {docs.map((d) => (
                <li key={d.name}>
                  <div>
                    <span className="doclist__name">{d.name}</span>
                    <span className="doclist__meta">
                      {d.kind} · {d.pages.length} pages · {d.chunks.length} passages
                    </span>
                  </div>
                  <button type="button" className="icon-btn" onClick={() => removeDoc(d.name)} aria-label={`Remove ${d.name}`}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No documents yet.</p>
          )}

          <div className="privacy">
            <strong>Privacy:</strong> files are read in your browser and never uploaded.
            {llmOn ? " To write an answer, only the five best-matching passages are sent to the LLM." : ""}
          </div>

          <div className={`mode ${llmOn ? "is-on" : ""}`}>
            <span className="mode__dot" aria-hidden="true" />
            {llmOn === null ? "Checking for an LLM…" : llmOn ? "LLM answers on" : "Search-only mode"}
            <span className="mode__hint">
              {llmOn
                ? "Answers are written by an LLM from your passages, with citations."
                : "No LLM is connected, so answers are the best-matching sentences from your documents."}
            </span>
          </div>
        </aside>

        <section className="chat">
          <form
            className="ask"
            onSubmit={(e) => {
              e.preventDefault();
              ask();
            }}
          >
            <label htmlFor="q" className="sr-only">
              Your question
            </label>
            <input
              id="q"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder={docs.length ? "Ask a question about your documents" : "Add a document first"}
              maxLength={500}
              disabled={docs.length === 0}
            />
            <button type="submit" className="btn btn--primary" disabled={!question.trim() || docs.length === 0 || asking}>
              {asking ? "Searching…" : "Ask"}
            </button>
          </form>

          {hasSamples ? (
            <div className="suggestions">
              {SAMPLE_QUESTIONS.map((q) => (
                <button key={q} type="button" className="chip" onClick={() => ask(q)}>
                  {q}
                </button>
              ))}
            </div>
          ) : null}

          {docs.length === 0 ? (
            <div className="empty">
              <h2>How it works</h2>
              <ol>
                <li>Your files are split into short passages, each with its page number.</li>
                <li>Your question is matched against every passage with BM25, the ranking method behind classic search engines.</li>
                <li>The best passages become numbered sources. The answer cites them, so every claim can be checked.</li>
              </ol>
              <p>Start with the sample documents, or drop in your own PDF.</p>
            </div>
          ) : null}

          {answer ? (
            <article className="answer" aria-live="polite">
              <div className="answer__head">
                <span className="answer__q">{answer.question}</span>
                <span className={`badge ${answer.mode === "llm" ? "is-llm" : ""}`}>
                  {answer.mode === "llm" ? `AI answer${answer.model ? ` · ${answer.model}` : ""}` : answer.mode === "none" ? "No match" : "Best-matching sentences"}
                </span>
              </div>

              {answer.notice ? <p className="notice">{answer.notice} Showing the best-matching sentences instead.</p> : null}

              {answer.mode === "none" ? (
                <p>No passage in your documents matches this question. Try other words.</p>
              ) : null}

              {answer.mode === "llm" ? (
                <p className="answer__text">
                  {answer.parts.map((p, i) =>
                    p.type === "cite" ? <CiteChip key={i} n={p.n} onSelect={selectSource} /> : <span key={i}>{p.text}</span>
                  )}
                </p>
              ) : null}

              {answer.mode === "extractive" ? (
                <ul className="answer__sentences">
                  {answer.sentences.map((s) => (
                    <li key={s.sentence}>
                      <Highlighted text={s.sentence} terms={answer.terms} /> <CiteChip n={s.source} onSelect={selectSource} />
                    </li>
                  ))}
                </ul>
              ) : null}

              {answer.sources.length ? (
                <div className="sources">
                  <h3>Sources</h3>
                  {answer.sources.map((s) => (
                    <div
                      key={s.n}
                      ref={(el) => {
                        sourceRefs.current[s.n] = el;
                      }}
                      className={`source ${selected === s.n ? "is-selected" : ""}`}
                    >
                      <div className="source__head">
                        <span className="source__n">{s.n}</span>
                        <span className="source__doc">{s.doc}</span>
                        <span className="source__page">page {s.page}</span>
                      </div>
                      <p className="source__text">
                        <Highlighted text={s.text} terms={answer.terms} />
                      </p>
                    </div>
                  ))}
                </div>
              ) : null}
            </article>
          ) : null}

          {docs.length ? (
            <p className="stats">
              {docs.length} documents · {totalPages} pages · {index.n} passages · {index.df.size} distinct terms
            </p>
          ) : null}
        </section>
      </main>

      <footer className="foot">
        Retrieval runs entirely in your browser: PDF text extraction, chunking, and BM25 ranking written from scratch.
        The optional LLM step runs through a small serverless function with input limits and rate limiting.{" "}
        <a href="https://github.com/si-brigui/ask-your-docs" target="_blank" rel="noreferrer">
          Source on GitHub
        </a>
      </footer>
    </div>
  );
}
