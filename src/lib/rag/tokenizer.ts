/**
 * Search tokenizer shared by BM25 indexing and querying.
 *
 * - NFKC normalization + lowercase.
 * - Latin letters / digits → word tokens (`[\p{Script=Latin}\p{Nd}]+`).
 * - Greek letters and math symbols → one token per symbol.
 * - CJK (Han / Hiragana / Katakana / Hangul) runs → character bigrams.
 *   Documents additionally index every CJK unigram so 1-char queries can
 *   match; queries only emit unigrams for 1-char CJK runs.
 */

export type TokenizeMode = 'document' | 'query';

const CJK_CHAR = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3005\u3006\u30FC\uFF70]/u;
const WORD_CHAR = /[\p{Script=Latin}\p{Nd}]/u;
const SYMBOL_CHAR = /[\p{Script=Greek}\u2200-\u22FF\u2190-\u21FF\u2A00-\u2AFF\u27C0-\u27EF\u2980-\u29FF\u00B1\u00D7\u00F7\u221E]/u;

export function normalizeForSearch(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}

export function isCjkChar(ch: string): boolean {
  return CJK_CHAR.test(ch);
}

function pushCjkRun(run: string[], mode: TokenizeMode, out: string[]): void {
  if (run.length === 0) return;
  if (run.length === 1) {
    out.push(run[0]!);
    return;
  }
  for (let i = 0; i + 1 < run.length; i++) out.push(run[i]! + run[i + 1]!);
  if (mode === 'document') for (const ch of run) out.push(ch);
}

export function tokenize(text: string, mode: TokenizeMode = 'document'): string[] {
  const norm = normalizeForSearch(text);
  const out: string[] = [];
  let word = '';
  let cjk: string[] = [];
  const flushWord = () => {
    if (word) out.push(word);
    word = '';
  };
  const flushCjk = () => {
    pushCjkRun(cjk, mode, out);
    cjk = [];
  };
  for (const ch of norm) {
    if (WORD_CHAR.test(ch)) {
      flushCjk();
      word += ch;
    } else if (CJK_CHAR.test(ch)) {
      flushWord();
      cjk.push(ch);
    } else if (SYMBOL_CHAR.test(ch)) {
      flushWord();
      flushCjk();
      out.push(ch);
    } else {
      flushWord();
      flushCjk();
    }
  }
  flushWord();
  flushCjk();
  return out;
}

export function tokenizeQuery(text: string): string[] {
  return tokenize(text, 'query');
}
