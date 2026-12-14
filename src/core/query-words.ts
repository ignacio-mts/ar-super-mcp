import { foldText } from "./equivalents.js";

/**
 * Palabras de la búsqueda para el plan de la lista. No es un dato del sitio
 * y no filtra `price` ni los grupos por EAN.
 */
export function queryContentTokens(query: string): string[] {
  return foldText(query)
    .split(" ")
    .filter((token) => /[a-z]/.test(token) && token.length >= 3);
}

/** "huevos"/"huevo" y "crema"/"cremoso". No es un diccionario: saca una s final y luego -oso/-osa/-ado/-ada o una vocal. */
export function stem(token: string): string {
  let word = token;
  if (word.length >= 5 && /[aeiou]s$/.test(word) && !word.endsWith("ss")) word = word.slice(0, -1);
  if (word.length >= 6 && /(?:oso|osa|ado|ada)$/.test(word)) return word.slice(0, -3);
  if (word.length >= 5 && /[aeiou]$/.test(word)) return word.slice(0, -1);
  return word;
}

const SAME_STEM: string[][] = [
  ["talc", "polv"],
  ["shamp", "champ"],
];

const OPTIONAL_STEM = new Set(["bebe", "concentr"]);

const BLOCKS: Array<{ query: RegExp; name: RegExp }> = [
  { query: /\bhuev/, name: /\b(chocolate|kinder|pascua|ferrero|sorpresa|bombon|confite|rocher)\b/ },
  { query: /\b(bebe|bebes|infantil|baby)\b/, name: /\b(desinfectante|ayudin|lavandina|limpiador|cocina)\b/ },
  { query: /\b(shampoo|champu)\b/, name: /\b(acondicionador|balsamo)\b/ },
];

const SYNONYM_WORD: Record<string, string> = {
  talco: "polvo",
  polvo: "talco",
};

function sameStem(left: string, right: string): boolean {
  if (left === right) return true;
  return SAME_STEM.some((group) => group.includes(left) && group.includes(right));
}

function tokenHits(need: string, have: Set<string>): boolean {
  if (have.has(need)) return true;
  const rooted = stem(need);
  if (rooted.length < 4) return false;
  for (const token of have) {
    if (sameStem(rooted, stem(token))) return true;
  }
  return false;
}

function contentTokens(query: string, relaxed: boolean): string[] {
  const tokens = queryContentTokens(query);
  if (!relaxed) return tokens;
  return tokens.filter((token) => !OPTIONAL_STEM.has(stem(token)));
}

/** true si el nombre trae otra categoría que comparte una palabra con la búsqueda (huevo de chocolate, toallita de limpieza, acondicionador). */
export function nameConflicts(query: string, name: string): boolean {
  const foldedQuery = foldText(query);
  const foldedName = foldText(name);
  for (const block of BLOCKS) {
    if (!block.query.test(foldedQuery) || !block.name.test(foldedName)) continue;
    if (block.name.test(foldedQuery)) continue;
    if (block.query.source.includes("shampoo") && /\b(shampoo|champu)\b/.test(foldedName)) continue;
    return true;
  }
  return false;
}

export function passesQueryTokens(query: string, name: string, relaxed = false): boolean {
  const need = contentTokens(query, relaxed);
  if (!need.length) return false;
  const have = new Set(foldText(name).split(" ").filter(Boolean));
  return need.every((token) => tokenHits(token, have));
}

export function resultHitsQuery(query: string, products: Array<{ name: string }>): boolean {
  return products.some((product) => passesQueryTokens(query, product.name) && !nameConflicts(query, product.name));
}

function singularOf(token: string): string | null {
  if (token.length < 5 || !/[aeiou]s$/.test(token) || token.endsWith("ss")) return null;
  return token.slice(0, -1);
}

function pluralOf(token: string): string | null {
  if (token.endsWith("s") || token.length < 4 || !/[aeiou]$/.test(token)) return null;
  return `${token}s`;
}

function replaceWord(query: string, from: string, to: string): string {
  return foldText(query).replace(new RegExp(`\\b${from}\\b`, "g"), to);
}

/** Singular, plural o talco/polvo. Como mucho tres, y ninguna es la búsqueda original. */
export function alternateQueries(query: string): string[] {
  const folded = foldText(query);
  const tokens = queryContentTokens(query);
  const found: string[] = [];
  const add = (value: string) => {
    const next = foldText(value);
    if (!next || next === folded || found.includes(next)) return;
    found.push(next);
  };
  for (const token of tokens) {
    const singular = singularOf(token);
    if (singular) add(replaceWord(folded, token, singular));
  }
  for (const token of tokens) {
    const plural = pluralOf(token);
    if (plural) add(replaceWord(folded, token, plural));
  }
  for (const token of tokens) {
    const alt = SYNONYM_WORD[token];
    if (alt) add(replaceWord(folded, token, alt));
  }
  return found.slice(0, 3);
}

export async function withQueryWordFallback<T extends { query: string; products: Array<{ name: string }>; note?: string; searchNote?: string }>(
  query: string,
  current: T,
  again: (nextQuery: string) => Promise<T>,
): Promise<T> {
  if (resultHitsQuery(query, current.products)) return current;
  for (const nextQuery of alternateQueries(query)) {
    let retry: T;
    try {
      retry = await again(nextQuery);
    } catch {
      continue;
    }
    if (!resultHitsQuery(query, retry.products) && !resultHitsQuery(nextQuery, retry.products)) continue;
    const searchNote = `La búsqueda «${query}» no trajo un nombre con esas palabras. Se publican resultados de «${nextQuery}».`;
    return {
      ...retry,
      query,
      searchNote,
      note: [retry.note, searchNote].filter(Boolean).join(" "),
    };
  }
  return current;
}
