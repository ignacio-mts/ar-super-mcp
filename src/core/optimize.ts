import { parseNameSize } from "./name-size.js";
import { round2 } from "./money.js";
import { foldText } from "./equivalents.js";
import { quotePurchases, type PaymentPlan, type PaymentPromoRule, type QuoteLine } from "./payment-quotes.js";
import type { Product, SearchResult } from "./types.js";

export type PlanMatchType = "query_tokens" | "same_product_different_size";

export interface PickedLine {
  query: string;
  quantity: number;
  store: string;
  matchType: PlanMatchType;
  /** 0.9 si el tamaño del nombre coincide con el de la búsqueda. 0.7 si es la misma unidad y otra cantidad. 0.6 si no había tamaño comparable. */
  confidence: number;
  shelfTotal: number;
  product: Product;
}

export interface StorePlan {
  id: string;
  kind: "single_store" | "split";
  stores: string[];
  lines: PickedLine[];
  missing: string[];
  shelfTotal: number;
  payment: PaymentPlan;
  bestNetTotal: number;
  bestPaymentMethod?: string;
  example: boolean;
  recommended: boolean;
}

export interface BasketItem {
  query: string;
  quantity: number;
  results: SearchResult[];
}

export interface OptimizeReport {
  note: string;
  items: number;
  plans: StorePlan[];
}

interface Candidate {
  product: Product;
  store: string;
  matchType: PlanMatchType;
  confidence: number;
}

export function queryContentTokens(query: string): string[] {
  return foldText(query)
    .split(" ")
    .filter((token) => /[a-z]/.test(token) && token.length >= 3);
}

/** "crema" y "cremoso" comparten tallo. No es un diccionario: saca -oso/-osa/-ado/-ada o una vocal final. */
function stem(token: string): string {
  if (token.length >= 6 && /(?:oso|osa|ado|ada)$/.test(token)) return token.slice(0, -3);
  if (token.length >= 5 && /[aeiou]$/.test(token)) return token.slice(0, -1);
  return token;
}

function tokenHits(need: string, have: Set<string>): boolean {
  if (have.has(need)) return true;
  const rooted = stem(need);
  if (rooted === need || rooted.length < 4) return false;
  for (const token of have) {
    if (stem(token) === rooted) return true;
  }
  return false;
}

/** Cada palabra de la búsqueda (3 letras o más, sin el número) tiene que estar en el nombre. */
export function passesQueryTokens(query: string, name: string): boolean {
  const need = queryContentTokens(query);
  if (!need.length) return false;
  const have = new Set(foldText(name).split(" ").filter(Boolean));
  return need.every((token) => tokenHits(token, have));
}

export function pickProduct(query: string, products: Array<{ store: string; product: Product }>): Candidate | null {
  const matches = products.filter(
    (entry) => entry.product.available && entry.product.price != null && entry.product.price > 0 && passesQueryTokens(query, entry.product.name),
  );
  if (!matches.length) return null;
  const wanted = parseNameSize(query);
  const sameUnit = wanted
    ? matches.filter((entry) => entry.product.sizeFromName?.unit === wanted.unit && entry.product.derivedUnitPrice)
    : [];
  const pool = sameUnit.length ? sameUnit : matches;
  const compareUnit = sameUnit.length > 0;
  const ranked = [...pool].sort((left, right) => {
    if (compareUnit) {
      const unitDelta =
        (left.product.derivedUnitPrice?.pricePerUnit ?? Number.POSITIVE_INFINITY) -
        (right.product.derivedUnitPrice?.pricePerUnit ?? Number.POSITIVE_INFINITY);
      if (unitDelta !== 0) return unitDelta;
    }
    const priceDelta = (left.product.price ?? 0) - (right.product.price ?? 0);
    if (priceDelta !== 0) return priceDelta;
    return left.product.name.localeCompare(right.product.name) || left.store.localeCompare(right.store);
  });
  const chosen = ranked[0];
  const size = chosen.product.sizeFromName;
  const differs =
    Boolean(wanted && size && wanted.unit === size.unit && !sameAmount(wanted.amount, size.amount));
  const confidence = differs ? 0.7 : compareUnit ? 0.9 : 0.6;
  return {
    product: chosen.product,
    store: chosen.store,
    matchType: differs ? "same_product_different_size" : "query_tokens",
    confidence,
  };
}

function sameAmount(left: number, right: number): boolean {
  const scale = Math.max(Math.abs(left), Math.abs(right), 1e-9);
  return Math.abs(left - right) / scale <= 0.02;
}

function toLine(query: string, quantity: number, candidate: Candidate): PickedLine {
  const price = candidate.product.price ?? 0;
  return {
    query,
    quantity,
    store: candidate.store,
    matchType: candidate.matchType,
    confidence: candidate.confidence,
    shelfTotal: round2(price * quantity),
    product: candidate.product,
  };
}

function lineQuotes(lines: PickedLine[]): QuoteLine[] {
  return lines.map((line, index) => ({
    id: `${line.store}:${line.product.skuId || line.product.id}:${index}`,
    store: line.store,
    name: line.product.name,
    ...(line.product.brand ? { brand: line.product.brand } : {}),
    quantity: line.quantity,
    unitPrice: line.product.price,
  }));
}

function buildPlan(
  id: string,
  kind: StorePlan["kind"],
  lines: PickedLine[],
  missing: string[],
  rules: PaymentPromoRule[],
  on: Date,
): StorePlan {
  const shelfTotal = round2(lines.reduce((sum, line) => sum + line.shelfTotal, 0));
  const groups = [...new Set(lines.map((line) => line.store))].sort().map((store) => lineQuotes(lines.filter((line) => line.store === store)));
  const payment = quotePurchases(groups, rules, on);
  const best = payment.quotes.reduce<{ net: number; method?: string }>(
    (current, quote) => (quote.netTotal < current.net ? { net: quote.netTotal, method: quote.paymentMethod } : current),
    { net: shelfTotal },
  );
  const stores = [...new Set(lines.map((line) => line.store))].sort();
  return {
    id,
    kind,
    stores,
    lines,
    missing,
    shelfTotal,
    payment,
    bestNetTotal: round2(best.net),
    ...(best.method && best.net + 0.001 < shelfTotal ? { bestPaymentMethod: best.method } : {}),
    example: payment.example,
    recommended: false,
  };
}

function byCost(left: Candidate, right: Candidate): number {
  const lu = left.product.derivedUnitPrice?.pricePerUnit;
  const ru = right.product.derivedUnitPrice?.pricePerUnit;
  const sameUnit = left.product.derivedUnitPrice?.unit && left.product.derivedUnitPrice.unit === right.product.derivedUnitPrice?.unit;
  if (sameUnit && lu != null && ru != null && lu !== ru) return lu - ru;
  return (left.product.price ?? 0) - (right.product.price ?? 0) || left.store.localeCompare(right.store);
}

/**
 * Arma planes de una sola cadena y uno repartido.
 * La cantidad es la que pidió quien llama: si elige un envase más grande, no se convierte a la misma cantidad de producto.
 * Las promos se calculan por compra de cada cadena (el mínimo no suma cadenas distintas) y un tope mensual se aplica dentro de cada quote.
 */
export function optimizeBasket(items: BasketItem[], rules: PaymentPromoRule[], on: Date = new Date()): OptimizeReport {
  const picks = items.map((item) => {
    const offers = item.results.flatMap((result) => result.products.map((product) => ({ store: result.store, product })));
    const byStore = new Map<string, Candidate>();
    for (const store of new Set(offers.map((offer) => offer.store))) {
      const chosen = pickProduct(
        item.query,
        offers.filter((offer) => offer.store === store),
      );
      if (chosen) byStore.set(store, chosen);
    }
    return { item, byStore };
  });
  const storeIds = [...new Set(picks.flatMap((pick) => [...pick.byStore.keys()]))].sort();
  const plans: StorePlan[] = [];
  for (const store of storeIds) {
    const lines: PickedLine[] = [];
    const missing: string[] = [];
    for (const pick of picks) {
      const chosen = pick.byStore.get(store);
      if (!chosen) missing.push(pick.item.query);
      else lines.push(toLine(pick.item.query, pick.item.quantity, chosen));
    }
    if (!lines.length) continue;
    plans.push(buildPlan(`single:${store}`, "single_store", lines, missing, rules, on));
  }
  const splitLines: PickedLine[] = [];
  const splitMissing: string[] = [];
  for (const pick of picks) {
    const options = [...pick.byStore.values()].sort(byCost);
    if (!options.length) splitMissing.push(pick.item.query);
    else splitLines.push(toLine(pick.item.query, pick.item.quantity, options[0]));
  }
  if (splitLines.length) plans.push(buildPlan("split", "split", splitLines, splitMissing, rules, on));
  const complete = plans.filter((plan) => plan.missing.length === 0);
  const pool = complete.length ? complete : plans;
  const best = [...pool].sort(
    (left, right) => left.missing.length - right.missing.length || left.bestNetTotal - right.bestNetTotal || left.id.localeCompare(right.id),
  )[0];
  if (best) best.recommended = true;
  return {
    items: items.length,
    plans,
    note: "Plan calculado por este servidor, no por el sitio. Una línea entra si cada palabra de la búsqueda está en el nombre. crema también acepta cremoso (se saca -oso/-osa/-ado/-ada o una vocal final). Entre envases de la misma unidad gana el menor precio derivado (price / tamaño del nombre). La cantidad no se convierte: 1 unidad de 1 l no reemplaza media unidad de 500 ml. Las promos salen de las reglas que mandó quien llama. example true no es una promo vigente. Conviene revisar matchType antes de comprar.",
  };
}
