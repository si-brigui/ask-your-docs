const STOPWORDS = new Set(
  (
    "meaning meanings definition define defined explain explains describe tell please give bedeutet bedeutung erkläre erklären beschreibe definiere " +
    "a an and are as at be been but by can could do does for from had has have how i if in into is it its " +
    "me my no not of on or our so than that the their them then there these they this to was we were what " +
    "when where which who why will with would you your about after all also any before both each few more " +
    "most other some such only own same too very just should now up out over under again further once " +
    "der die das den dem des ein eine einen einem einer eines und oder aber auch als am an auf aus bei bin " +
    "bis bist da damit dann dass dem den denn dir doch du durch er es euch für hat hatte ich ihr im in ist " +
    "ja kann man mit nach nicht noch nur ob sich sie sind so über um uns unter vom von vor war wenn wer wie " +
    "wir wird wo zu zum zur sein seine ihre welche welcher welches was"
  ).split(" ")
);

const SUFFIXES = ["ungen", "ingen", "ing", "ung", "ies", "ied", "ed", "en", "er", "es", "e", "s"];

export function normalize(text) {
  return text
    .toLowerCase()
    .replace(/ß/g, "ss")
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "");
}

function stripOnce(word) {
  for (const suffix of SUFFIXES) {
    if (word.length - suffix.length >= 4 && word.endsWith(suffix)) {
      return word.slice(0, word.length - suffix.length);
    }
  }
  return word;
}

export function stem(word) {
  let current = word;
  for (let i = 0; i < 3; i++) {
    const next = stripOnce(current);
    if (next === current) break;
    current = next;
  }
  return current;
}

export function tokenize(text) {
  return normalize(text)
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w))
    .map(stem);
}

export function splitSentences(text) {
  const pieces = text
    .split(/\n+|\s*[▪•●◦‣■□➢►]\s*/)
    .flatMap((line) => line.replace(/\s+/g, " ").split(/(?<=[.!?])\s+(?=[A-ZÄÖÜ0-9"“„(])/))
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  const merged = [];
  let carry = "";
  for (const piece of pieces) {
    const short = piece.split(" ").length < 4 && !/[.!?:]$/.test(piece);
    if (short) {
      carry = carry ? `${carry} ${piece}` : piece;
      continue;
    }
    merged.push(carry ? `${carry}: ${piece}` : piece);
    carry = "";
  }
  if (carry) merged.push(carry);
  return merged;
}

export function highlight(text, queryTerms) {
  const terms = new Set(queryTerms);
  const parts = [];
  const re = /[A-Za-zÀ-ÿ0-9]+|[^A-Za-zÀ-ÿ0-9]+/g;
  let match;
  while ((match = re.exec(text))) {
    const piece = match[0];
    const isWord = /[A-Za-zÀ-ÿ0-9]/.test(piece[0]);
    const hit = isWord && terms.has(stem(normalize(piece)));
    const last = parts[parts.length - 1];
    if (last && last.hit === hit && !hit) last.text += piece;
    else parts.push({ text: piece, hit });
  }
  return parts;
}
