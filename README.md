# Ask your docs

**Ask questions about your PDFs and get answers that cite the page they come from.**

Drop in PDFs or text files, ask a question in English or German, and get an answer where every claim points to a numbered source with its document and page. Click a citation to see the exact passage.

![An LLM answer with clickable citations and highlighted sources](docs/llm-answer.jpg)

## Two modes

| Mode | When | What you get |
| --- | --- | --- |
| **LLM answers** | A Groq API key is set on the server | A short written answer that cites its sources, like `[1]` and `[2]` |
| **Search-only** | No key (for example when running locally) | The best-matching sentences from your documents, each with its source |

The search-only mode costs nothing and works offline. It is also the fallback when the LLM is busy or its free quota is used up.

![Search-only mode answering a German question from page 5](docs/search-only.jpg)

## How it works

1. **Read.** PDFs are parsed in the browser with pdf.js, page by page. Text and Markdown files are split into pages at paragraph borders.
2. **Chunk.** Each page is cut into passages of about 120 words with a 30-word overlap, so an answer that sits on a chunk border is not lost. Every passage keeps its document name and page number.
3. **Index.** Passages are tokenized (lowercase, umlauts normalized, English and German stopwords removed, light stemming) and indexed for **BM25**, the ranking function behind classic search engines.
4. **Retrieve.** The question is scored against every passage. The top five become numbered sources.
5. **Answer.**
   - With an LLM, a serverless function builds the prompt on the server: the model must answer only from the sources, cite them in brackets and say so when the documents do not answer the question.
   - Without one, sentences in the sources are ranked by how many question terms they contain, weighted by the rank of their source.

### Security and cost

- The browser never sees the API key. The function only accepts a question (max 500 characters) and up to five sources (max 1,200 characters each), builds the prompt itself and caps the answer at 400 tokens, so it cannot be used as a general-purpose LLM proxy.
- Each visitor can ask 20 questions per hour.
- With a Groq account on the free tier and no payment method, requests beyond the quota are refused, not billed.
- Your files never leave the browser. In LLM mode, only the five passages used for the answer are sent.

## Project structure

```
src/
  rag/
    text.js         normalization, tokenizer, stemmer, sentence splitter, highlighting
    chunk.js        pages to overlapping passages, plain text to pages
    bm25.js         inverted statistics and BM25 scoring
    answer.js       numbered sources, extractive answers, citation parsing
    prompt.js       request validation and prompt building (shared with the function)
    pdf.js          PDF text extraction with pdf.js
    llm.js          client for the serverless function
    rag.test.js     tests
  samples/          two sample documents written for this demo (English and German)
  App.jsx           upload, question, answer and source views
netlify/
  functions/llm.mjs serverless function: validation, rate limit, Groq call
```

## Tests

```bash
npm test
```

20 tests cover tokenizing and stemming in both languages, chunk overlaps and page numbers, BM25 weighting, retrieval of the right page in English and German, extractive answers, citation parsing, request validation and the serverless function (with a mocked LLM): missing key, invalid input, answer forwarding and the rate limit.

## Run it

```bash
npm install
npm run dev
```

This runs in search-only mode. To enable LLM answers on Netlify:

1. Create a free account at console.groq.com and an API key.
2. In Netlify, open **Site configuration → Environment variables** and add `GROQ_API_KEY`. Optionally set `GROQ_MODEL` to another model from the Groq console.
3. Redeploy. The badge in the app switches to **LLM answers on**.

## Ideas for next steps

- Hybrid retrieval: add sentence embeddings and combine them with BM25.
- OCR for scanned PDFs.
- Show the cited passage directly inside the rendered PDF page.

---

Built by [Mohamed Radhi Brigui](https://mohamed-radhi-brigui-portfolio.netlify.app), M.Sc. Computer Science student at TU Braunschweig.

## License

[MIT](LICENSE)
