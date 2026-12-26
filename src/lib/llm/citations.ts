import type { Citation } from '../../types/index';

export type CitationToken = { kind: 'text'; text: string } | { kind: 'citation'; label: string; citations: Citation[] };

// [S1] / [S1, S2] / [S1][S2] / ［S1］ / [S1、S2] (half- or full-width brackets, letters and digits).
const GROUP_RE = /[[［]\s*([SＳsｓ][0-9０-９]+(?:\s*[,，、;；]\s*[SＳsｓ][0-9０-９]+)*)\s*[\]］]/g;
const ID_RE = /[SＳsｓ][0-9０-９]+/g;

function normalizeId(raw: string): string {
  return raw.normalize('NFKC').toUpperCase();
}

/**
 * Splits model output into plain text and citation tokens. Only sourceIds
 * present in `citations` are converted; unknown (hallucinated) ids are kept
 * verbatim as plain text.
 */
export function parseCitationTokens(text: string, citations: Citation[]): CitationToken[] {
  const known = new Map<string, Citation>();
  for (const c of citations) known.set(normalizeId(c.sourceId), c);
  const tokens: CitationToken[] = [];
  const pushText = (t: string) => {
    if (!t) return;
    const last = tokens[tokens.length - 1];
    if (last && last.kind === 'text') last.text += t;
    else tokens.push({ kind: 'text', text: t });
  };

  let cursor = 0;
  GROUP_RE.lastIndex = 0;
  for (let m = GROUP_RE.exec(text); m; m = GROUP_RE.exec(text)) {
    const ids = (m[1] ?? '').match(ID_RE) ?? [];
    const found: Citation[] = [];
    const unknown: string[] = [];
    const seen = new Set<string>();
    for (const raw of ids) {
      const id = normalizeId(raw);
      if (seen.has(id)) continue;
      seen.add(id);
      const c = known.get(id);
      if (c) found.push(c);
      else unknown.push(raw);
    }
    if (found.length === 0) continue; // leave the whole bracket as plain text
    pushText(text.slice(cursor, m.index));
    tokens.push({ kind: 'citation', label: found.map((c) => c.sourceId).join(', '), citations: found });
    if (unknown.length > 0) pushText(`[${unknown.join(', ')}]`);
    cursor = m.index + m[0].length;
  }
  pushText(text.slice(cursor));
  return tokens;
}

/** Ids of known citations actually referenced in the text (in first-use order). */
export function citedSourceIds(text: string, citations: Citation[]): string[] {
  const out: string[] = [];
  for (const t of parseCitationTokens(text, citations)) {
    if (t.kind !== 'citation') continue;
    for (const c of t.citations) if (!out.includes(c.sourceId)) out.push(c.sourceId);
  }
  return out;
}
