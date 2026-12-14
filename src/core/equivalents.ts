import { priceSpan } from "./money.js";
import type { BaseUnit, Product, SearchResult, SetPriceRange } from "./types.js";

export type EquivalentMatchType = "normalized_name" | "same_product_different_size";

export interface EquivalentOffer {
  store: string;
  matchType: EquivalentMatchType;
  /**
   * No es una probabilidad. 0.9 es el mismo texto normalizado y el mismo tamaño.
   * 0.7 es la misma marca, las mismas palabras y otra cantidad de la misma unidad.
   */
  confidence: number;
  /** true si otra oferta del grupo trae el mismo EAN. El grupo igual no es un EAN único. */
  sharesEan: boolean;
  product: Product;
}

export interface EquivalentGroup {
  key: string;
  matchType: EquivalentMatchType;
  confidence: number;
  brand: string;
  unit: BaseUnit;
  tokens: string[];
  offers: EquivalentOffer[];
  shelfPriceRange: SetPriceRange | null;
  /** Mínimo y máximo de derivedUnitPrice. Sale del nombre, no del sitio. */
  unitPriceRange: { minPrice: number; maxPrice: number; unit: BaseUnit; source: "derived" } | null;
}

const PACKAGING = new Set([
  "bolsa",
  "paquete",
  "pack",
  "botella",
  "bot",
  "doypack",
  "lata",
  "sachet",
  "pouch",
  "brick",
  "pet",
  "ttb",
  "unidad",
  "unidades",
]);

const STOP = new Set([
  "de",
  "del",
  "la",
  "las",
  "el",
  "los",
  "y",
  "en",
  "con",
  "para",
  "por",
  "un",
  "una",
  "al",
  "x",
  ...PACKAGING,
]);

export function foldText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Palabras del nombre sin la marca, sin el número y sin el envase. */
export function coreTokens(name: string, brand?: string): string[] {
  const brandTokens = new Set(foldText(brand || "").split(" ").filter(Boolean));
  const tokens: string[] = [];
  for (const token of foldText(name).split(" ")) {
    if (token.length < 3) continue;
    if (STOP.has(token) || brandTokens.has(token)) continue;
    if (/^\d+$/.test(token)) continue;
    tokens.push(token);
  }
  return tokens;
}

function sameAmount(left: number, right: number): boolean {
  const scale = Math.max(Math.abs(left), Math.abs(right), 1e-9);
  return Math.abs(left - right) / scale <= 0.02;
}

/**
 * Agrupa ofertas de distinta cadena por marca (la que publicó el sitio), palabras del nombre y unidad.
 * No toca los grupos de EAN exacto. Sin marca o sin tamaño en el nombre, la oferta no entra.
 * Dos ofertas entran al mismo grupo solo si las palabras que quedan son las mismas.
 */
export function matchEquivalents(results: SearchResult[]): EquivalentGroup[] {
  const buckets = new Map<string, Array<{ product: Product; store: string; tokens: string[] }>>();
  for (const result of results) {
    for (const product of result.products) {
      const brand = product.brand?.trim();
      const size = product.sizeFromName;
      if (!brand || !size) continue;
      const tokens = coreTokens(product.name, brand);
      if (!tokens.length) continue;
      const key = `${foldText(brand)}|${size.unit}|${tokens.join(" ")}`;
      const bucket = buckets.get(key) || [];
      bucket.push({ product, store: result.store, tokens });
      buckets.set(key, bucket);
    }
  }
  const groups: EquivalentGroup[] = [];
  for (const [key, bucket] of buckets) {
    if (bucket.length < 2) continue;
    const eans = bucket.map((entry) => entry.product.ean?.trim() || "").filter(Boolean);
    if (eans.length === bucket.length && new Set(eans).size === 1) continue;
    const amounts = bucket.map((entry) => entry.product.sizeFromName?.amount || 0);
    const sameSize = amounts.every((amount) => sameAmount(amount, amounts[0]));
    const matchType: EquivalentMatchType = sameSize ? "normalized_name" : "same_product_different_size";
    const confidence = sameSize ? 0.9 : 0.7;
    const tokenText = key.split("|").slice(2).join("|");
    const sample = bucket[0].product;
    const offers: EquivalentOffer[] = bucket.map((entry) => {
      const ean = entry.product.ean?.trim();
      const sharesEan = Boolean(ean && bucket.some((other) => other !== entry && other.product.ean?.trim() === ean));
      return { store: entry.store, matchType, confidence, sharesEan, product: entry.product };
    });
    offers.sort((left, right) => left.store.localeCompare(right.store) || left.product.name.localeCompare(right.product.name));
    const unitPrices = offers.map((offer) => offer.product.derivedUnitPrice?.pricePerUnit);
    const span = priceSpan(unitPrices);
    groups.push({
      key,
      matchType,
      confidence,
      brand: sample.brand?.trim() || "",
      unit: sample.sizeFromName?.unit || "un",
      tokens: tokenText ? tokenText.split(" ") : [],
      offers,
      shelfPriceRange: priceSpan(offers.map((offer) => offer.product.price)),
      unitPriceRange: span ? { ...span, unit: sample.sizeFromName?.unit || "un", source: "derived" } : null,
    });
  }
  groups.sort((left, right) => left.key.localeCompare(right.key));
  return groups;
}
