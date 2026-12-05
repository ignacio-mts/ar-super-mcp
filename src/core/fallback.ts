import type { Product } from "./types.js";

export interface CategoryBrands {
  id: string;
  /** Frases normalizadas que disparan el mapa. */
  queries: string[];
  /** El resultado de buscar la marca tiene que mencionar alguna de estas. */
  hints: string[];
  brands: string[];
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

/** Variantes de acentos y de singular/plural. No repite la búsqueda original. */
export function queryVariants(query: string): string[] {
  const trimmed = query.trim().replace(/\s+/g, " ");
  const plain = stripAccents(trimmed);
  const variants: string[] = [];
  if (plain.toLowerCase() !== trimmed.toLowerCase()) variants.push(plain);
  const words = plain.split(/\s+/).filter(Boolean);
  if (!words.length) return unique(variants);
  const last = words[words.length - 1];
  let flipped = last;
  if (/(ces|nes|les|res)$/.test(last) && last.length > 4) flipped = last.slice(0, -2);
  else if (last.endsWith("s") && last.length > 3) flipped = last.slice(0, -1);
  else flipped = `${last}s`;
  words[words.length - 1] = flipped;
  const plural = words.join(" ");
  if (plural.toLowerCase() !== trimmed.toLowerCase() && plural.toLowerCase() !== plain.toLowerCase()) variants.push(plural);
  return unique(variants);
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
  return category.hints.some((hint) => blob.includes(normalizeQuery(hint)));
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
    const rows = await run(variant, limit);
    if (!rows.length) continue;
    return {
      products: rows.slice(0, limit).map((product) => ({ ...product, matchedVia: "variant" as const, fallbackQuery: variant })),
      matchedVia: "variant",
      fallbackQuery: variant,
    };
  }

  const category = categoryFor(query);
  if (!category) return { products: [], matchedVia: "original" };
  const buckets: Product[][] = [];
  const used: string[] = [];
  for (const brand of category.brands) {
    const rows = await run(brand, Math.max(limit, 8));
    const relevant = rows
      .filter((product) => productMatchesCategory(product, category))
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
