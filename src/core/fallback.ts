import { farFromMedian, round2 } from "./money.js";
import type { Product } from "./types.js";

/** Precio que puede entrar a un rango. Un producto no relacionado nunca entra. */
export function priceUnlessUnrelated(product: Product): number | null {
  if (product.unrelated || !product.available || product.priceReliable === false) return null;
  const price = product.price ?? 0;
  return price > 0 ? price : null;
}

export interface CategoryBrands {
  id: string;
  /** Frases normalizadas que disparan el mapa. */
  queries: string[];
  /** El resultado tiene que mencionar estas palabras. Con matchAll, todas. */
  hints: string[];
  brands: string[];
  matchAll?: boolean;
  /** Aunque cumpla las hints, estos textos no son de la categoría. */
  exclude?: string[];
  /** Otras frases antes de buscar por marca. No se pluraliza a ciegas. */
  alternatives?: string[];
}

export const CATEGORY_BRANDS: CategoryBrands[] = [
  {
    id: "papel higienico",
    queries: ["papel higienico", "papel higienicos"],
    hints: ["papel", "higien"],
    brands: ["Higienol", "Elite", "Campanita", "Felpita"],
  },
  {
    id: "leche",
    queries: ["leche", "leches"],
    hints: ["leche"],
    brands: ["La Serenisima", "Sancor", "Ilolay"],
  },
  {
    id: "yerba",
    queries: ["yerba", "yerbas"],
    hints: ["yerba"],
    brands: ["Playadito", "Taragui", "Cruz de Malta", "Rosamonte"],
  },
  {
    id: "aceite",
    queries: ["aceite", "aceites"],
    hints: ["aceite"],
    brands: ["Natura", "Cocinero", "Cañuelas"],
  },
  {
    id: "arroz",
    queries: ["arroz", "arroces"],
    hints: ["arroz"],
    brands: ["Gallo", "Lucchetti", "Dos Hermanos"],
  },
  {
    id: "fideos",
    queries: ["fideo", "fideos"],
    hints: ["fideo"],
    brands: ["Matarazzo", "Lucchetti", "Don Vicente"],
  },
  {
    id: "detergente",
    queries: ["detergente", "detergentes"],
    hints: ["detergente"],
    brands: ["Magistral", "Ala", "Cif"],
  },
  {
    id: "jabon en polvo",
    queries: ["jabon en polvo", "jabon polvo"],
    hints: ["jabon", "polvo"],
    brands: ["Skip", "Ala", "Ace"],
  },
  {
    id: "panales",
    queries: ["panal", "panales"],
    hints: ["panal"],
    brands: ["Pampers", "Babysec", "Huggies"],
  },
  {
    id: "cafe",
    queries: ["cafe", "cafes"],
    hints: ["cafe"],
    brands: ["La Virginia", "Cabrales", "Nescafe"],
  },
  {
    id: "azucar",
    queries: ["azucar", "azucares"],
    hints: ["azucar"],
    brands: ["Ledesma", "Domino", "Arcor"],
  },
  {
    id: "harina",
    queries: ["harina", "harinas"],
    hints: ["harina"],
    brands: ["Pureza", "Favorita", "Cañuelas", "Blancaflor"],
  },
  {
    id: "rollo de cocina",
    queries: ["rollo de cocina", "rollo cocina", "rollos de cocina", "rollos cocina"],
    hints: ["rollo", "cocina"],
    matchAll: true,
    exclude: ["servillet"],
    alternatives: ["rollo de cocina", "rollos de cocina", "rollo cocina", "rollos cocina"],
    brands: ["Elegante", "Elite", "Sussex", "Felpita"],
  },
];

export function stripAccents(value: string): string {
  return value.normalize("NFD").replace(/\p{M}/gu, "");
}

export function normalizeQuery(value: string): string {
  return stripAccents(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function unique(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const key = value.toLowerCase();
    if (!value || seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}

/** Solo estas palabras se pasan a plural. El resto no: "cocina" no es "cocinas". */
const PLURAL_HEADS = new Set([
  "leche",
  "yerba",
  "fideo",
  "arroz",
  "aceite",
  "detergente",
  "panal",
  "cafe",
  "azucar",
  "harina",
  "gaseosa",
  "yogur",
]);

const QUERY_STOP = new Set([
  "para",
  "con",
  "sin",
  "del",
  "las",
  "los",
  "una",
  "uno",
  "por",
  "de",
  "la",
  "el",
  "en",
  "un",
  "al",
  "sus",
]);

/** Palabras de la búsqueda que tienen que seguir presentes en cualquier respaldo. "pan" cuenta. */
export function significantTokens(query: string): string[] {
  return normalizeQuery(query)
    .split(" ")
    .filter((token) => token.length >= 3 && !QUERY_STOP.has(token) && !/^\d+$/.test(token));
}

function inflection(extra: string): boolean {
  return extra === "s" || extra === "es";
}

function wordMatches(word: string, token: string): boolean {
  if (!word) return false;
  if (word === token) return true;
  if (word.startsWith(token) && inflection(word.slice(token.length))) return true;
  if (token.startsWith(word) && word.length >= 3 && inflection(token.slice(word.length))) return true;
  // "arroz" y "arroces": la zeta del singular pasa a ces.
  if (token.endsWith("z") && word === `${token.slice(0, -1)}ces`) return true;
  if (word.endsWith("z") && token === `${word.slice(0, -1)}ces`) return true;
  return false;
}

/** "integral" matchea "integrales" y "huevos" matchea "huevo". "pan" no matchea "empanada" ni "arrocera". */
function wordHasToken(blob: string, token: string): boolean {
  return blob.split(" ").some((word) => wordMatches(word, token));
}

/**
 * Igual que wordHasToken, pero "sin azúcar" / "sin TACC" no cuenta como mención.
 * Si el término aparece otra vez sin el "sin", esa sí cuenta.
 */
function mentionsToken(blob: string, token: string): boolean {
  const words = blob.split(" ").filter((word) => word.length > 0);
  return words.some((word, index) => {
    if (index > 0 && words[index - 1] === "sin") return false;
    return wordMatches(word, token);
  });
}

function spanishPlural(word: string): string | undefined {
  if (word.length < 4 || word.endsWith("s")) return undefined;
  if (/[aeiou]$/.test(word)) return `${word}s`;
  if (word.endsWith("z")) return `${word.slice(0, -1)}ces`;
  return `${word}es`;
}

/**
 * Cuando la frase entera no trae nada: plural del último término y, si hace falta,
 * cada término significativo. El plural de vocal ("cocina" → "cocinas") no se prueba
 * si la frase ya tiene un mapa de marcas: ese plural ya se vio que trae otra cosa.
 */
function probeQueries(query: string): string[] {
  const plain = stripAccents(query.trim().replace(/\s+/g, " "));
  const words = plain.split(/\s+/).filter(Boolean);
  const probes: string[] = [];
  const category = categoryFor(query);
  if (words.length) {
    const last = words[words.length - 1].toLowerCase();
    const vowel = /[aeiou]$/.test(last);
    if (!vowel || !category) {
      const plural = spanishPlural(last);
      if (plural) probes.push([...words.slice(0, -1), plural].join(" "));
    }
  }
  const tokens = significantTokens(plain).sort((a, b) => b.length - a.length);
  if (tokens.length >= 2) {
    for (const token of tokens) probes.push(token);
  }
  const seen = new Set<string>([normalizeQuery(query), ...queryVariants(query).map((item) => normalizeQuery(item))]);
  return unique(probes).filter((probe) => {
    const key = normalizeQuery(probe);
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Variantes de acentos y, si corresponde, singular. No pluraliza a ciegas. */
export function queryVariants(query: string): string[] {
  const trimmed = query.trim().replace(/\s+/g, " ");
  const plain = stripAccents(trimmed);
  const variants: string[] = [];
  if (plain.toLowerCase() !== trimmed.toLowerCase()) variants.push(plain);
  const words = plain.split(/\s+/).filter(Boolean);
  if (!words.length) return unique(variants);
  const last = words[words.length - 1].toLowerCase();
  let flipped: string | undefined;
  if (/(ces|nes|les|res)$/.test(last) && last.length > 4) flipped = last.slice(0, -2);
  else if (last.endsWith("s") && last.length > 4) flipped = last.slice(0, -1);
  else if (PLURAL_HEADS.has(last)) flipped = `${last}s`;
  if (!flipped) return unique(variants);
  words[words.length - 1] = flipped;
  const next = words.join(" ");
  if (next.toLowerCase() !== trimmed.toLowerCase() && next.toLowerCase() !== plain.toLowerCase()) variants.push(next);
  return unique(variants);
}

/**
 * Un respaldo tiene que conservar todos los términos significativos.
 * El nombre, la marca o el árbol de categorías alcanzan ("picada" en Carnes).
 * Una servilleta no es un rollo de cocina, aunque la búsqueda deformada la traiga.
 */
export function relevantToQuery(product: Product, query: string): boolean {
  const name = normalizeQuery(`${product.name} ${product.brand || ""}`);
  const asked = normalizeQuery(query);
  if (/\brollo\b/.test(asked) && /servillet/.test(name) && !/servillet/.test(asked)) return false;
  if (/papel higien/.test(asked) && /servillet/.test(name)) return false;
  const tokens = significantTokens(asked);
  if (!tokens.length) return true;
  const blob = normalizeQuery(`${product.name} ${product.brand || ""} ${(product.categories || []).join(" ")}`);
  return tokens.every((token) => wordHasToken(blob, token));
}

export function categoryFor(query: string): CategoryBrands | undefined {
  const normalized = normalizeQuery(query);
  if (!normalized) return undefined;
  let best: { category: CategoryBrands; score: number } | undefined;
  for (const category of CATEGORY_BRANDS) {
    for (const phrase of [category.id, ...category.queries]) {
      const key = normalizeQuery(phrase);
      if (!key) continue;
      const hit = normalized === key || normalized.startsWith(`${key} `) || normalized.endsWith(` ${key}`) || normalized.includes(` ${key} `);
      if (!hit) continue;
      if (!best || key.length > best.score) best = { category, score: key.length };
    }
  }
  return best?.category;
}

export function productMatchesCategory(product: Product, category: CategoryBrands): boolean {
  const blob = normalizeQuery(`${product.name} ${product.brand || ""}`);
  if (category.exclude?.some((hint) => blob.includes(normalizeQuery(hint)))) return false;
  const hints = category.hints.map((hint) => normalizeQuery(hint)).filter(Boolean);
  if (!hints.length) return true;
  if (category.matchAll) return hints.every((hint) => blob.includes(hint));
  return hints.some((hint) => blob.includes(hint));
}

function dedupeKey(product: Product): string {
  const ean = product.ean?.replace(/\D/g, "");
  if (ean && ean.length >= 8) return `ean:${ean}`;
  return `sku:${product.store}:${product.id}:${product.skuId}`;
}

export async function searchWithFallback(
  query: string,
  limit: number,
  run: (text: string, limit: number) => Promise<Product[]>,
): Promise<{ products: Product[]; matchedVia: "original" | "variant" | "brand"; fallbackQuery?: string }> {
  const original = await run(query, limit);
  if (original.length) return { products: original.slice(0, limit), matchedVia: "original" };

  for (const variant of queryVariants(query)) {
    const rows = (await run(variant, limit)).filter((product) => relevantToQuery(product, query));
    if (!rows.length) continue;
    return {
      products: rows.slice(0, limit).map((product) => ({ ...product, matchedVia: "variant" as const, fallbackQuery: variant })),
      matchedVia: "variant",
      fallbackQuery: variant,
    };
  }

  const category = categoryFor(query);
  if (category?.alternatives?.length) {
    for (const alt of category.alternatives) {
      if (normalizeQuery(alt) === normalizeQuery(query)) continue;
      const rows = (await run(alt, limit)).filter(
        (product) => relevantToQuery(product, query) && productMatchesCategory(product, category),
      );
      if (!rows.length) continue;
      return {
        products: rows.slice(0, limit).map((product) => ({ ...product, matchedVia: "variant" as const, fallbackQuery: alt })),
        matchedVia: "variant",
        fallbackQuery: alt,
      };
    }
  }
  for (const probe of probeQueries(query)) {
    const rows = (await run(probe, Math.max(limit, 24))).filter((product) => relevantToQuery(product, query));
    if (!rows.length) continue;
    return {
      products: rows.slice(0, limit).map((product) => ({ ...product, matchedVia: "variant" as const, fallbackQuery: probe })),
      matchedVia: "variant",
      fallbackQuery: probe,
    };
  }

  if (!category) return { products: [], matchedVia: "original" };
  const buckets: Product[][] = [];
  const used: string[] = [];
  for (const brand of category.brands) {
    const rows = await run(brand, Math.max(limit, 24));
    const relevant = rows
      .filter((product) => productMatchesCategory(product, category) && relevantToQuery(product, query))
      .map((product) => ({ ...product, matchedVia: "brand" as const, fallbackQuery: brand }));
    if (!relevant.length) continue;
    used.push(brand);
    buckets.push(relevant);
  }
  const merged: Product[] = [];
  const seen = new Set<string>();
  for (let index = 0; merged.length < limit; index += 1) {
    let grew = false;
    for (const bucket of buckets) {
      const product = bucket[index];
      if (!product) continue;
      grew = true;
      const key = dedupeKey(product);
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(product);
      if (merged.length >= limit) break;
    }
    if (!grew) break;
  }
  if (!merged.length) return { products: [], matchedVia: "original" };
  return { products: merged, matchedVia: "brand", fallbackQuery: used.join(", ") };
}

const GROCERY_WORD =
  /\b(arroz|fideo|leche|queso|yogur|yerba|cafe|azucar|harina|aceite|pan|galletita|gaseosa|agua|cerveza|vino|carne|pollo|huevo|jamon|manteca|dulce|detergente|jabon|panal|fiambre)\b/;

const APPLIANCE =
  /\b(arrocera|electric[ao]s?|vaporera|heladera|licuadora|pava|microondas|tostadora|cafetera|freezer|batidora|multiprocesadora|tablet|smartphone|celular|notebook|auricular|parlante|televisor|anafe|aire acondicionado)\b/;

const NON_FOOD_CATEGORY = /electro|tecnolog|bazar|ferreter|textil|indumentaria|libreria|juguete|electronica/;
const FOOD_CATEGORY = /almacen|lacteo|queso|bebida|fresco|verdul|carnic|panader|fiambre|congelad|desayuno|limpieza|perfumer|arroz|fideo/;
const FOOD_TOP = /almacen|fresco|fruta|verdul|carnic|panader|fiambre|lacteo|bebida|desayuno|congelad|comestible|infusion/;
/** Fresco, congelado o carnicería: un bocadito o un nugget sigue siendo ese alimento. */
const SAME_FOOD_TOP = /fresco|congelad|carnic|ave|fiambre/;
const GENERIC_SEGMENT = new Set(["almacen", "frescos", "alimentos", "comestibles", "supermercado"]);
const OFF_SEGMENT = /mascota|golosina|confite|chocolate|electro|bazar|juguete|librer|textil|indumentaria|ferreter|snack|perfum|cuidado|limpieza|hogar/;
const FLAVOR_WORD = /^(sabor|aroma|saboriz.*)$/;

function categoryPaths(product: Product): string[][] {
  const paths: string[][] = [];
  for (const raw of product.categories || []) {
    const parts = raw
      .split("/")
      .map((part) => normalizeQuery(part))
      .filter((part) => part && part !== "categorias" && part !== "categoria");
    if (parts.length) paths.push(parts);
  }
  return paths;
}

function tokenScore(product: Product, tokens: string[]): number {
  const name = normalizeQuery(`${product.name} ${product.brand || ""}`);
  return tokens.reduce((sum, token) => sum + (mentionsToken(name, token) ? 1 : 0), 0);
}

/**
 * La rama que comparten los resultados que mejor coinciden con la búsqueda.
 * Se salta la raíz genérica (Frescos, Almacén): el salamín también es Frescos.
 * Entre las ramas con la misma cantidad de anclas, queda la más alta.
 * Con preferDeep, queda la más específica: la familia (Aves) y no el departamento.
 */
function dominantSegment(products: Product[], tokens: string[], preferDeep = false): string | undefined {
  if (!tokens.length) return undefined;
  const scored = products.map((product) => ({ product, score: tokenScore(product, tokens) }));
  const max = Math.max(0, ...scored.map((row) => row.score));
  if (max === 0) return undefined;
  const anchors = scored.filter((row) => row.score === max).map((row) => row.product);
  const counts = new Map<string, { count: number; depth: number }>();
  for (const anchor of anchors) {
    const seen = new Set<string>();
    for (const path of categoryPaths(anchor)) {
      path.forEach((segment, depth) => {
        if (GENERIC_SEGMENT.has(segment) || seen.has(segment)) return;
        seen.add(segment);
        const prev = counts.get(segment) || { count: 0, depth };
        prev.count += 1;
        prev.depth = Math.min(prev.depth, depth);
        counts.set(segment, prev);
      });
    }
  }
  let maxCount = 0;
  for (const stat of counts.values()) {
    if (stat.count > maxCount) maxCount = stat.count;
  }
  if (!(maxCount * 2 > anchors.length)) return undefined;
  let best: { segment: string; depth: number } | undefined;
  for (const [segment, stat] of counts) {
    if (stat.count !== maxCount) continue;
    if (!best || (preferDeep ? stat.depth > best.depth : stat.depth < best.depth)) best = { segment, depth: stat.depth };
  }
  return best?.segment;
}

function sharesSegment(product: Product, segment: string): boolean {
  return categoryPaths(product).some((path) => path.includes(segment));
}

function offDepartment(query: string, product: Product, dominant: string | undefined): boolean {
  if (OFF_SEGMENT.test(normalizeQuery(query))) return false;
  const paths = categoryPaths(product);
  if (!paths.length) return false;
  const off = paths.some((path) => path.some((segment) => OFF_SEGMENT.test(segment)));
  if (!off) return false;
  if (dominant && sharesSegment(product, dominant)) return false;
  // Coto guarda las galletitas saladas bajo Snacks. El nombre es la búsqueda; un chip no.
  const snackOnly = paths.every((path) => path.every((segment) => !OFF_SEGMENT.test(segment) || /\bsnacks?\b/.test(segment)));
  const normalizedName = normalizeQuery(product.name);
  const cookie =
    /\bgalletitas?\b|\bcrackers?\b/.test(normalizedName) ||
    (/\btostadas?\b/.test(normalizedName) && /\barroz\b/.test(normalizedName));
  if (snackOnly && cookie && headMatchesQuery(product, query)) return false;
  return true;
}

export function isGroceryQuery(query: string): boolean {
  const normalized = normalizeQuery(query);
  if (!normalized) return false;
  if (categoryFor(normalized)) return true;
  if (GROCERY_WORD.test(normalized)) return true;
  const stems = GROCERY_WORD.source.replace(/\\b/g, "").replace(/[()]/g, "").split("|");
  return significantTokens(normalized).some((token) => stems.some((stem) => wordHasToken(token, stem)));
}

function offCategory(query: string, product: Product): boolean {
  const asked = normalizeQuery(query);
  if (APPLIANCE.test(asked)) return false;
  const blob = normalizeQuery(`${product.name} ${product.brand || ""}`);
  if (APPLIANCE.test(blob)) return true;
  const cats = (product.categories || []).map((category) => normalizeQuery(category));
  if (!cats.length) return false;
  const nonFood = cats.some((category) => NON_FOOD_CATEGORY.test(category));
  const food = cats.some((category) => FOOD_CATEGORY.test(category) || GROCERY_WORD.test(category));
  return nonFood && !food;
}

/** Primera palabra de contenido: "nuggets de pollo" no es el mismo tipo que "pollo fresco". */
export function productHead(product: Product): string | undefined {
  const brand = new Set(normalizeQuery(product.brand || "").split(" ").filter((token) => token.length >= 3));
  const tokens = normalizeQuery(product.name)
    .split(" ")
    .filter((token) => token.length >= 3 && !QUERY_STOP.has(token) && !brand.has(token) && !/^\d+$/.test(token));
  return tokens[0];
}

function singularNoun(word: string): string {
  return word.endsWith("s") && word.length > 3 ? word.slice(0, -1) : word;
}

/** Galleta y galletita son el mismo encabezado. Tostada entra cuando las dos hablan de arroz. */
function cakeSynonym(left: string, right: string): boolean {
  const a = singularNoun(left);
  const b = singularNoun(right);
  return (a === "galleta" || a === "galletita") && (b === "galleta" || b === "galletita");
}

function riceCakeQuery(product: Product, query: string): boolean {
  const name = normalizeQuery(`${product.name} ${product.brand || ""}`);
  const asked = normalizeQuery(query);
  if (!/\barroz\b/.test(name) || !/\barroz\b/.test(asked)) return false;
  const cakes = /\b(?:galletas?|galletitas?|tostadas?)\b/;
  return cakes.test(name) && cakes.test(asked);
}

export function headMatchesQuery(product: Product, query: string): boolean {
  const head = productHead(product);
  const tokens = significantTokens(query);
  if (head && tokens.some((token) => wordHasToken(head, token) || wordHasToken(token, head) || cakeSynonym(head, token))) {
    return true;
  }
  return riceCakeQuery(product, query);
}

/** El nombre no dice lo que se buscó. "Sin azúcar" no cuenta como mención de azúcar. */
function nameMissesQuery(product: Product, query: string): boolean {
  const tokens = significantTokens(query);
  if (!tokens.length) return false;
  const name = normalizeQuery(`${product.name} ${product.brand || ""}`);
  return tokens.every((token) => !mentionsToken(name, token));
}

/** Primera palabra de una rama: "pollo trozado" es pollo; "galletas de arroz" no es arroz. */
function segmentLead(segment: string): string | undefined {
  const tokens = segment.split(" ").filter((token) => token.length >= 3 && !QUERY_STOP.has(token));
  return tokens[0];
}

/** "Azúcar y edulcorantes" nombra dos productos. "Pollo trozado" no: no tiene "y". */
function mixedShelf(segment: string, query: string): boolean {
  if (!/(^| )y( |$)/.test(segment)) return false;
  return significantTokens(query).some((token) => wordHasToken(segment, token) || wordHasToken(token, segment));
}

/** Un segmento nombra la búsqueda sin ser un estante mixto ("arroz", "arroces", no "arroz y legumbres"). */
function pureQuerySegment(segment: string, query: string): boolean {
  if (mixedShelf(segment, query)) return false;
  const tokens = significantTokens(query);
  if (!tokens.length) return false;
  const lead = segmentLead(segment);
  if (lead && tokens.some((token) => wordHasToken(lead, token) || wordHasToken(token, lead))) return true;
  return tokens.some((token) => wordHasToken(segment, token) || wordHasToken(token, segment));
}

/**
 * El nombre propio (edulcorante, stevia) gana al estante mixto que también dice la búsqueda.
 * No gana si otra rama del mismo producto es la búsqueda sola ("arroz" debajo de "arroz y legumbres").
 */
function headLosesToMixedShelf(product: Product, query: string): boolean {
  if (headMatchesQuery(product, query)) return false;
  const paths = categoryPaths(product);
  if (paths.some((path) => path.some((segment) => pureQuerySegment(segment, query)))) return false;
  return paths.some((path) => path.some((segment) => mixedShelf(segment, query)));
}

function topSegment(product: Product): string | undefined {
  return categoryPaths(product)[0]?.[0];
}

/** "Sabor manzana" o "aroma manzana": el término es el gusto, no el producto. "De" no cuenta: "lomitos de atún" sigue siendo atún. */
function modifierOnly(product: Product, query: string): boolean {
  if (headMatchesQuery(product, query)) return false;
  const tokens = significantTokens(query);
  if (!tokens.length) return false;
  const words = normalizeQuery(`${product.name} ${product.brand || ""}`)
    .split(" ")
    .filter((word) => word.length > 0);
  return tokens.every((token) => {
    const hits = words.flatMap((word, index) => (wordMatches(word, token) ? [index] : []));
    if (!hits.length) return false;
    return hits.every((index) => index > 0 && FLAVOR_WORD.test(words[index - 1] || ""));
  });
}

function offShelf(product: Product): boolean {
  return categoryPaths(product).some((path) => path.some((segment) => OFF_SEGMENT.test(segment)));
}

/**
 * El departamento lo votan los productos cuyo nombre empieza por la búsqueda.
 * Mascotas, perfumería o un "sabor X" no definen de qué es la búsqueda.
 * Si nadie empieza así, votan los que nombran el término y no están en otro rubro.
 */
/** "té" tiene dos letras y igual es la búsqueda. Una stopword de dos letras no. */
function queryTokens(query: string): string[] {
  const tokens = significantTokens(query);
  if (tokens.length) return tokens;
  return normalizeQuery(query)
    .split(" ")
    .filter((token) => token.length >= 2 && !QUERY_STOP.has(token) && !/^\d+$/.test(token));
}

function dominantTop(products: Product[], query: string): string | undefined {
  const tokens = queryTokens(query);
  const headHits = products.filter((product) => headMatchesQuery(product, query) && !offShelf(product));
  const tokenHits = products.filter((product) => {
    if (offShelf(product) || modifierOnly(product, query)) return false;
    if (!tokens.length || tokenScore(product, tokens) === 0) return false;
    return true;
  });
  const anchors = headHits.length ? headHits : tokenHits;
  const counts = new Map<string, number>();
  for (const product of anchors) {
    const top = topSegment(product);
    if (!top) continue;
    counts.set(top, (counts.get(top) ?? 0) + 1);
  }
  let best: { top: string; count: number } | undefined;
  for (const [top, count] of counts) {
    if (!best || count > best.count) best = { top, count };
  }
  if (!best || !(best.count * 2 > anchors.length)) return undefined;
  return best.top;
}

function foodResultSet(products: Product[], query: string): boolean {
  const top = dominantTop(products, query);
  return top != null && FOOD_TOP.test(top);
}

/**
 * La rama está encabezada por lo que se buscó (Pollo, Pollo trozado).
 * En un estante mixto ("azúcar y edulcorantes") el otro producto del nombre no entra.
 */
function categoryLedByQuery(product: Product, query: string): boolean {
  const tokens = significantTokens(query);
  const head = productHead(product);
  if (!tokens.length) return false;
  for (const path of categoryPaths(product)) {
    for (const segment of path) {
      const lead = segmentLead(segment);
      if (!lead || !tokens.some((token) => wordHasToken(lead, token) || wordHasToken(token, lead))) continue;
      if (head && tokens.every((token) => !wordHasToken(head, token)) && wordHasToken(segment, head)) continue;
      return true;
    }
  }
  return false;
}

/**
 * Un preparado del mismo alimento en fresco, congelados o carnicería (nuggets de pollo,
 * bocaditos) sigue siendo la búsqueda. Una tostada o una sidra, en otro pasillo, no.
 */
function sameFoodForm(product: Product, query: string): boolean {
  if (nameMissesQuery(product, query) || modifierOnly(product, query) || offShelf(product)) return false;
  const top = topSegment(product);
  return top != null && SAME_FOOD_TOP.test(top);
}

/** Manda al final lo que no es de la categoría y lo deja fuera del priceRange. */
export function applyQueryRelevance(query: string, products: Product[]): Product[] {
  if (!isGroceryQuery(query) && !foodResultSet(products, query)) return products;
  const tokens = significantTokens(query);
  const focused = products.filter(
    (product) => !offShelf(product) && (headMatchesQuery(product, query) || categoryLedByQuery(product, query)),
  );
  const pool = focused.length ? focused : products;
  const dominant = dominantSegment(pool, tokens);
  const family = dominantSegment(pool, tokens, true);
  const department = dominantTop(products, query);
  const marked = products.map((product) => {
    const categoryMiss =
      dominant != null && categoryPaths(product).length > 0 && !sharesSegment(product, dominant);
    const mixed = headLosesToMixedShelf(product, query);
    const inFamily =
      !mixed && ((family != null && sharesSegment(product, family)) || categoryLedByQuery(product, query));
    const sameForm = sameFoodForm(product, query);
    const otherDepartment =
      department != null &&
      !headMatchesQuery(product, query) &&
      topSegment(product) != null &&
      topSegment(product) !== department &&
      !inFamily &&
      !sameForm;
    const stray =
      offCategory(query, product) ||
      offDepartment(query, product, dominant) ||
      modifierOnly(product, query) ||
      otherDepartment ||
      (nameMissesQuery(product, query) && !inFamily) ||
      (categoryMiss && !headMatchesQuery(product, query) && !inFamily && !sameForm);
    if (!stray) return product;
    const alerts = [...(product.alerts ?? [])];
    const note = "No está relacionado con la búsqueda. Queda al final y no entra en el rango de precios.";
    if (!alerts.includes(note)) alerts.push(note);
    return { ...product, unrelated: true, alerts };
  });
  return [...marked.filter((product) => !product.unrelated), ...marked.filter((product) => product.unrelated)];
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function leafCategory(product: Product): string {
  let leaf = "";
  let depth = -1;
  for (const path of categoryPaths(product)) {
    const specific = path.filter((segment) => !GENERIC_SEGMENT.has(segment));
    const last = specific[specific.length - 1];
    if (last && specific.length > depth) {
      leaf = last;
      depth = specific.length;
    }
  }
  return leaf;
}

/**
 * Misma unidad, mismo tipo (nombre + categoría) y un tamaño del mismo orden.
 * Base 4: 500 g queda junto a 1 kg (no arma un grupo de tres que se juzga solo).
 * 250 g sigue en otra banda, así el impalpable no mueve la mediana del kilo.
 */
/** Oliva no se mide contra girasol, ni el yamaní contra el largo fino. */
export function productSubtype(name: string): string {
  const text = normalizeQuery(name);
  if (/\byamani\b/.test(text)) return "yamani";
  if (/\bimpalpable\b/.test(text)) return "impalpable";
  if (/\bmascabo\b/.test(text)) return "mascabo";
  if (/\borganic[ao]s?\b/.test(text)) return "organica";
  if (/\blight\b/.test(text)) return "light";
  if (/\bintegral\b/.test(text)) return "integral";
  if (/\bdeshidrat/.test(text)) return "deshidratada";
  if (/\boliva\b/.test(text) && /\bgirasol\b/.test(text)) return "mezcla";
  if (/\boliva\b/.test(text)) return "oliva";
  if (/\bgirasol\b/.test(text)) return "girasol";
  return "";
}

function groupHead(product: Product, query: string | undefined): string {
  if (query) {
    const name = normalizeQuery(`${product.name} ${product.brand || ""}`);
    const hit = significantTokens(query).find((token) => mentionsToken(name, token));
    if (hit) return hit;
  }
  return productHead(product) || "";
}

function unitGroupKey(product: Product, query?: string): string {
  const unit = product.unit!;
  const band = unit.amount > 0 ? String(Math.round(Math.log(unit.amount) / Math.log(4))) : "0";
  return [unit.unit, groupHead(product, query), productSubtype(product.name), leafCategory(product), band].join("|");
}

/**
 * El producto que mejor nombra la búsqueda no sale del rango. Si hay varios
 * del mismo tipo, se protege el grupo que está cerca de su propia mediana:
 * un solo precio imposible sí puede marcarse.
 */
function keepsPrimary(product: Product, group: Product[], query: string | undefined): boolean {
  if (!query || !headMatchesQuery(product, query)) return false;
  const peers = group.filter((peer) => headMatchesQuery(peer, query));
  if (peers.length < 3) return true;
  const mid = median(peers.map((peer) => peer.unit!.pricePerUnit));
  return !farFromMedian(product.unit!.pricePerUnit, mid);
}

/**
 * La mediana se calcula por tipo de producto (y hace falta un grupo de al menos 3).
 * Una búsqueda mezcla pollo entero con nuggets, o azúcar de 1 kg con sobres caros:
 * una sola mediana de toda la búsqueda marca justo lo que se pidió.
 * El precio de góndola no se toca: el outlier solo sale del priceRange.
 */
export function markUnitPriceOutliers(products: Product[], query?: string): Product[] {
  const groups = new Map<string, Product[]>();
  for (const product of products) {
    if (!product.available || product.unrelated) continue;
    const unit = product.unit;
    if (!unit || unit.unit === "un" || !(unit.pricePerUnit > 0)) continue;
    const key = unitGroupKey(product, query);
    const list = groups.get(key) ?? [];
    list.push(product);
    groups.set(key, list);
  }
  const notes = new Map<Product, string>();
  for (const group of groups.values()) {
    if (group.length < 3) continue;
    const mid = median(group.map((product) => product.unit!.pricePerUnit));
    for (const product of group) {
      const value = product.unit!.pricePerUnit;
      if (!farFromMedian(value, mid) || keepsPrimary(product, group, query)) continue;
      notes.set(
        product,
        `Outlier: el precio por ${product.unit!.unit} (${round2(value)}) se aleja de la mediana de su tipo (${round2(mid)}), 3 veces o más, o un tercio o menos.`,
      );
    }
  }
  if (!notes.size) return products;
  return products.map((product) => {
    const note = notes.get(product);
    if (!note) return product;
    const alerts = [...(product.alerts ?? [])];
    if (!alerts.includes(note)) alerts.push(note);
    return { ...product, outlier: true, alerts, price: product.price };
  });
}
