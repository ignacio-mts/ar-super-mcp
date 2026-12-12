import type { Product } from "./types.js";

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

const QUERY_STOP = new Set(["para", "con", "sin", "del", "las", "los", "una", "uno", "por"]);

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

/** Una servilleta no es un rollo de cocina, aunque la búsqueda deformada la traiga. */
export function relevantToQuery(product: Product, query: string): boolean {
  const name = normalizeQuery(`${product.name} ${product.brand || ""}`);
  const asked = normalizeQuery(query);
  if (/\brollo\b/.test(asked) && /servillet/.test(name) && !/servillet/.test(asked)) return false;
  if (/papel higien/.test(asked) && /servillet/.test(name)) return false;
  const tokens = asked.split(" ").filter((token) => token.length > 3 && !QUERY_STOP.has(token));
  if (!tokens.length) return true;
  return tokens.some((token) => name.includes(token));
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
  /\b(arroz|fideo|leche|queso|yogur|yerba|cafe|azucar|harina|aceite|pan|galletita|gaseosa|agua|cerveza|vino|carne|pollo|huevo|manteca|dulce|detergente|jabon|panal|fiambre)\b/;

const APPLIANCE =
  /\b(arrocera|electric[ao]s?|vaporera|heladera|licuadora|pava|microondas|tostadora|cafetera|freezer|batidora|multiprocesadora|tablet|smartphone|celular|notebook|auricular|parlante|televisor|anafe|aire acondicionado)\b/;

const NON_FOOD_CATEGORY = /electro|tecnolog|bazar|ferreter|textil|indumentaria|libreria|juguete|electronica/;
const FOOD_CATEGORY = /almacen|lacteo|queso|bebida|fresco|verdul|carnic|panader|fiambre|congelad|desayuno|limpieza|perfumer|arroz|fideo/;

export function isGroceryQuery(query: string): boolean {
  const normalized = normalizeQuery(query);
  if (!normalized) return false;
  if (categoryFor(normalized)) return true;
  return GROCERY_WORD.test(normalized);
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

/** Manda al final lo que no es de la categoría y lo deja fuera del priceRange. */
export function applyQueryRelevance(query: string, products: Product[]): Product[] {
  if (!isGroceryQuery(query)) return products;
  const marked = products.map((product) => {
    if (!offCategory(query, product)) return product;
    const alerts = [...(product.alerts ?? [])];
    const note = "No está relacionado con la búsqueda. Queda al final y no entra en el rango de precios.";
    if (!alerts.includes(note)) alerts.push(note);
    return { ...product, unrelated: true, alerts };
  });
  return [...marked.filter((product) => !product.unrelated), ...marked.filter((product) => product.unrelated)];
}
