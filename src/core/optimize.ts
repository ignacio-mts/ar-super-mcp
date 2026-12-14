import { parseNameSize } from "./name-size.js";
import { round2 } from "./money.js";
import { nameConflicts, passesQueryTokens } from "./query-words.js";
import { quotePurchases, type PaymentPlan, type PaymentPromoRule, type QuoteLine } from "./payment-quotes.js";
import type { Product, SearchResult } from "./types.js";

export { passesQueryTokens, queryContentTokens } from "./query-words.js";

export type PlanMatchType = "query_tokens" | "same_product_different_size";

/** Otro envase, de la misma unidad, más barato por unidad que la línea elegida. No entra en el total. */
export interface SizeAlternative {
  store: string;
  product: Product;
  /** Pesos de menos por unidad frente a la línea elegida. Sale de derivedUnitPrice, no del sitio. */
  savingPerUnit: number;
  unit: string;
  shelfTotal: number;
}

export interface PickedLine {
  query: string;
  quantity: number;
  store: string;
  matchType: PlanMatchType;
  /** 0.9 si el tamaño del nombre coincide con el de la búsqueda. 0.7 si es la misma unidad y otra cantidad. 0.6 si no había tamaño comparable. */
  confidence: number;
  shelfTotal: number;
  product: Product;
  /** Otros tamaños más baratos por unidad. Vacío si no hay. No se suman al plan. */
  alternatives?: SizeAlternative[];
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

interface Offer {
  store: string;
  product: Product;
}

interface Candidate {
  product: Product;
  store: string;
  matchType: PlanMatchType;
  confidence: number;
}

function byShelf(left: Offer, right: Offer): number {
  const priceDelta = (left.product.price ?? 0) - (right.product.price ?? 0);
  if (priceDelta !== 0) return priceDelta;
  return left.product.name.localeCompare(right.product.name) || left.store.localeCompare(right.store);
}

function unitPrice(product: Product): number | undefined {
  const value = product.derivedUnitPrice?.pricePerUnit;
  return value != null && Number.isFinite(value) ? value : undefined;
}

function byUnitThenShelf(left: Offer, right: Offer): number {
  const sameUnit = left.product.derivedUnitPrice?.unit && left.product.derivedUnitPrice.unit === right.product.derivedUnitPrice?.unit;
  const leftUnit = unitPrice(left.product);
  const rightUnit = unitPrice(right.product);
  if (sameUnit && leftUnit != null && rightUnit != null && leftUnit !== rightUnit) return leftUnit - rightUnit;
  return byShelf(left, right);
}

function priced(entry: Offer): boolean {
  return entry.product.available && entry.product.price != null && entry.product.price > 0;
}

function eligible(query: string, products: Offer[], relaxed: boolean): Offer[] {
  return products.filter(
    (entry) => priced(entry) && passesQueryTokens(query, entry.product.name, relaxed) && !nameConflicts(query, entry.product.name),
  );
}

function exactSize(offers: Offer[], wanted: { amount: number; unit: string }): Offer[] {
  return offers.filter(
    (entry) => entry.product.sizeFromName?.unit === wanted.unit && sameAmount(wanted.amount, entry.product.sizeFromName?.amount ?? Number.NaN),
  );
}

function closestSize(offers: Offer[], wanted: { amount: number; unit: string }): Offer[] {
  const sameUnit = offers.filter(
    (entry) => entry.product.sizeFromName?.unit === wanted.unit && (entry.product.sizeFromName?.amount ?? 0) > 0 && unitPrice(entry.product) != null,
  );
  if (!sameUnit.length) return [];
  const nearest = Math.min(...sameUnit.map((entry) => Math.abs((entry.product.sizeFromName?.amount ?? 0) - wanted.amount)));
  return sameUnit.filter((entry) => Math.abs((entry.product.sizeFromName?.amount ?? 0) - wanted.amount) <= nearest + 1e-9);
}

/**
 * Elige el envase del tamaño pedido (el más barato de góndola).
 * Si ese tamaño no está, elige la cantidad más cercana de la misma unidad, también por góndola.
 * No gana un envase más grande solo porque salga menos por litro o por kilo.
 */
export function pickProduct(query: string, products: Offer[]): Candidate | null {
  const strict = eligible(query, products, false);
  const relaxed = eligible(query, products, true);
  const wanted = parseNameSize(query);
  let pool: Offer[] = [];
  let differs = false;
  if (wanted) {
    const exact = exactSize(strict, wanted);
    const exactLoose = exactSize(relaxed, wanted);
    if (exact.length) pool = exact;
    else if (exactLoose.length) pool = exactLoose;
    else {
      const near = closestSize(strict, wanted);
      const nearLoose = closestSize(relaxed, wanted);
      if (near.length) pool = near;
      else if (nearLoose.length) pool = nearLoose;
      differs = pool.length > 0;
    }
  } else if (strict.length) pool = strict;
  else pool = relaxed;
  if (!pool.length) return null;
  const chosen = [...pool].sort(wanted ? byShelf : byUnitThenShelf)[0];
  const sized = Boolean(wanted && chosen.product.sizeFromName?.unit === wanted.unit);
  return {
    product: chosen.product,
    store: chosen.store,
    matchType: differs ? "same_product_different_size" : "query_tokens",
    confidence: differs ? 0.7 : sized ? 0.9 : 0.6,
  };
}

function listAlternatives(chosen: Candidate, offers: Offer[], query: string, quantity: number): SizeAlternative[] {
  const wanted = parseNameSize(query);
  const chosenUnit = unitPrice(chosen.product);
  const chosenSize = chosen.product.sizeFromName;
  if (!wanted || chosenUnit == null || !chosenSize || chosenSize.unit !== wanted.unit) return [];
  const bestBySize = new Map<string, Offer>();
  for (const offer of offers) {
    const size = offer.product.sizeFromName;
    const perUnit = unitPrice(offer.product);
    if (!size || size.unit !== wanted.unit || perUnit == null) continue;
    if (!(offer.product.available && offer.product.price != null && offer.product.price > 0)) continue;
    const relaxed = !passesQueryTokens(query, chosen.product.name);
    if (!passesQueryTokens(query, offer.product.name, relaxed) || nameConflicts(query, offer.product.name)) continue;
    if (sameAmount(size.amount, chosenSize.amount)) continue;
    if (perUnit >= chosenUnit) continue;
    const key = `${offer.store}:${size.amount}`;
    const current = bestBySize.get(key);
    if (!current || byShelf(offer, current) < 0) bestBySize.set(key, offer);
  }
  return [...bestBySize.values()]
    .map((offer) => {
      const perUnit = unitPrice(offer.product) ?? chosenUnit;
      return {
        store: offer.store,
        product: offer.product,
        savingPerUnit: round2(chosenUnit - perUnit),
        unit: chosenSize.unit,
        shelfTotal: round2((offer.product.price ?? 0) * quantity),
      };
    })
    .filter((alternative) => alternative.savingPerUnit > 0)
    .sort(
      (left, right) =>
        right.savingPerUnit - left.savingPerUnit ||
        left.shelfTotal - right.shelfTotal ||
        left.product.name.localeCompare(right.product.name) ||
        left.store.localeCompare(right.store),
    );
}

function sameAmount(left: number, right: number): boolean {
  const scale = Math.max(Math.abs(left), Math.abs(right), 1e-9);
  return Math.abs(left - right) / scale <= 0.02;
}

function toLine(query: string, quantity: number, candidate: Candidate, offers: Offer[]): PickedLine {
  const price = candidate.product.price ?? 0;
  const alternatives = listAlternatives(candidate, offers, query, quantity);
  return {
    query,
    quantity,
    store: candidate.store,
    matchType: candidate.matchType,
    confidence: candidate.confidence,
    shelfTotal: round2(price * quantity),
    product: candidate.product,
    ...(alternatives.length ? { alternatives } : {}),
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

/**
 * Arma planes de una sola cadena y uno repartido.
 * Cada línea es el tamaño pedido, si está. Otro envase más barato por unidad queda en alternatives y no entra en el total.
 * La cantidad no se convierte. Las promos se calculan por compra de cada cadena (el mínimo no suma cadenas distintas).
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
    return { item, offers, byStore, across: pickProduct(item.query, offers) };
  });
  const storeIds = [...new Set(picks.flatMap((pick) => [...pick.byStore.keys()]))].sort();
  const plans: StorePlan[] = [];
  for (const store of storeIds) {
    const lines: PickedLine[] = [];
    const missing: string[] = [];
    for (const pick of picks) {
      const chosen = pick.byStore.get(store);
      if (!chosen) missing.push(pick.item.query);
      else lines.push(toLine(pick.item.query, pick.item.quantity, chosen, pick.offers));
    }
    if (!lines.length) continue;
    plans.push(buildPlan(`single:${store}`, "single_store", lines, missing, rules, on));
  }
  const splitLines: PickedLine[] = [];
  const splitMissing: string[] = [];
  for (const pick of picks) {
    if (!pick.across) splitMissing.push(pick.item.query);
    else splitLines.push(toLine(pick.item.query, pick.item.quantity, pick.across, pick.offers));
  }
  if (splitLines.length) plans.push(buildPlan("split", "split", splitLines, splitMissing, rules, on));
  const complete = plans.filter((plan) => plan.missing.length === 0);
  const pool = complete.length ? complete : plans;
  const substitutions = (plan: StorePlan) => plan.lines.filter((line) => line.matchType === "same_product_different_size").length;
  const best = [...pool].sort(
    (left, right) =>
      left.missing.length - right.missing.length ||
      substitutions(left) - substitutions(right) ||
      left.bestNetTotal - right.bestNetTotal ||
      left.id.localeCompare(right.id),
  )[0];
  if (best) best.recommended = true;
  return {
    items: items.length,
    plans,
    note: "Plan calculado por este servidor, no por el sitio. Una línea entra si las palabras de la búsqueda están en el nombre. El singular y el plural se tratan igual, talco también es polvo, y bebe o concentrado no se exigen si el resto coincide. Un huevo de chocolate, una toallita de limpieza o un acondicionador no entran. Si el tamaño pedido está, se elige el más barato de ese tamaño. Si no se pidió tamaño, entre envases de la misma unidad gana el menor precio derivado. Otro envase más barato por unidad queda en alternatives y no entra en el total. Si ese tamaño no está, se elige la cantidad más cercana. La cantidad no se convierte. Un plan que cambia el tamaño no se recomienda si hay otro completo que lo mantiene. Las promos salen de las reglas que mandó quien llama. example true no es una promo vigente.",
  };
}
