import { applyQueryRelevance, normalizeQuery, priceUnlessUnrelated, productHead, productSubtype } from "../core/fallback.js";
import { farFromMedian, normalizePostal, priceSpan, round2, unitPriceFromFactor } from "../core/money.js";
import { enrichComparedProducts } from "../core/specs.js";
import type { BaseUnit, Product, SearchResult, SetPriceRange, StoreAdapter, StoreContext } from "../core/types.js";

export interface CompareOffer {
  store: string;
  storeName: string;
  product: Product;
  outlier?: boolean;
  alert?: string;
}

export interface CompareGroup {
  ean: string | null;
  name: string;
  offers: CompareOffer[];
  comparableUnit: BaseUnit | null;
  alerts: string[];
  /** Mínimo y máximo de los precios con stock. null si nadie tiene stock. */
  priceRange?: SetPriceRange | null;
  cheapest?: {
    store: string;
    price: number;
    unitPrice?: number;
    unit?: string;
  };
}

export function normalizeEan(ean: string | undefined): string | null {
  if (!ean) return null;
  const digits = ean.replace(/\D/g, "");
  if (digits.length < 8 || digits.length > 14) return null;
  return digits;
}

/** Sin stock o sin precio no vota la unidad comparable. Si nadie tiene precio, votan todos. */
function decidingOffers(offers: CompareOffer[]): CompareOffer[] {
  const priced = offers.filter(usablePrice);
  return priced.length ? priced : offers;
}

function sharedUnit(offers: CompareOffer[]): BaseUnit | null {
  const units = offers.map((offer) => offer.product.unit?.unit);
  const first = units[0];
  if (!first || units.some((unit) => unit !== first)) return null;
  return first;
}

function near(left: number, right: number): boolean {
  const scale = Math.max(left, right, 0.001);
  return Math.abs(left - right) / scale <= 0.08;
}

/** N o 1/N, un redondeo grosero (0,01 kg contra 0,035) o un gramo imposible. */
function cleanSizeGap(actual: number, consensus: number): boolean {
  if (!(actual > 0) || !(consensus > 0)) return false;
  const ratio = actual / consensus;
  const nearInt = (value: number) => {
    const rounded = Math.round(value);
    return rounded >= 2 && rounded <= 200 && Math.abs(value - rounded) / rounded <= 0.08;
  };
  if (nearInt(ratio) || nearInt(1 / ratio)) return true;
  const grams = actual * 1000;
  const other = consensus * 1000;
  const coarse = grams >= 10 && Math.abs(grams - Math.round(grams / 10) * 10) < 0.5;
  const precise = Math.abs(other - Math.round(other)) < 0.5 && Math.abs(other % 10) >= 1;
  if (coarse && precise && actual < consensus && other / grams <= 8) return true;
  return actual < 0.005 && consensus >= 0.005 && consensus / actual <= 200;
}

function clusterSizes(amounts: number[]): number[][] {
  const sorted = [...amounts].sort((a, b) => a - b);
  const groups: number[][] = [];
  for (const amount of sorted) {
    const last = groups[groups.length - 1];
    if (last && amount / last[0] <= 1.08) last.push(amount);
    else groups.push([amount]);
  }
  return groups;
}

/**
 * Mismo EAN en varias cadenas: si una sola se va por un factor limpio, manda la mayoría.
 * El precio de góndola no cambia. Metros distintos (30 m y 120 m) no se tocan.
 */
function applySizeConsensus(group: CompareGroup): void {
  const measured = group.offers.flatMap((offer) => {
    const unit = offer.product.unit;
    if (!unit || (unit.unit !== "kg" && unit.unit !== "l") || !(unit.amount > 0)) return [];
    return [{ offer, amount: unit.amount, unit: unit.unit }];
  });
  if (measured.length < 2) return;
  const unit = measured[0].unit;
  if (measured.some((row) => row.unit !== unit)) return;
  const clusters = clusterSizes(measured.map((row) => row.amount)).sort((a, b) => b.length - a.length);
  const winner = clusters[0];
  const runner = clusters[1];
  if (!winner || winner.length < 2 || (runner && winner.length <= runner.length)) return;
  const consensus = median(winner);
  for (const row of measured) {
    if (near(row.amount, consensus)) continue;
    if (!cleanSizeGap(row.amount, consensus)) continue;
    const price = row.offer.product.price;
    if (!(price != null && price > 0)) continue;
    const next = unitPriceFromFactor(consensus, unit, price);
    if (!next) continue;
    const note = `Consenso de EAN: ${row.amount} ${unit} no cierra con ${round2(consensus)} ${unit} de las otras cadenas. Se compara con ese tamaño.`;
    row.offer.product = {
      ...row.offer.product,
      unit: { ...next, confidence: "inferred", specSource: "ean:consenso" },
    };
    row.offer.alert = note;
    group.alerts.push(`${row.offer.storeName}: ${note}`);
  }
}

/** Mismo EAN con 30 m en una cadena y 120 m en otra: no comparar el $/m. */
function packsAgree(offers: CompareOffer[], unit: BaseUnit): boolean {
  const amounts = offers.map((offer) => (offer.product.unit?.unit === unit ? offer.product.unit.amount : undefined));
  if (amounts.some((amount) => amount == null || amount <= 0)) return false;
  const nums = amounts as number[];
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  return min > 0 && max / min <= 1.25;
}

function offerValue(offer: CompareOffer, unit: BaseUnit | null): number {
  if (unit === "un" && offer.product.unit?.pricePerRoll) return offer.product.unit.pricePerRoll;
  if (unit && offer.product.unit?.unit === unit) return offer.product.unit.pricePerUnit;
  return offer.product.price ?? Number.POSITIVE_INFINITY;
}

function everyOfferHasRollPrice(offers: CompareOffer[]): boolean {
  return offers.length > 0 && offers.every((offer) => (offer.product.unit?.pricePerRoll ?? 0) > 0);
}

function usablePrice(offer: CompareOffer): boolean {
  return offer.product.available && offer.product.priceReliable !== false && (offer.product.price ?? 0) > 0;
}

const GENERIC_TOKENS = new Set([
  "rollo",
  "rollos",
  "cocina",
  "papel",
  "higienico",
  "hoja",
  "doble",
  "simple",
  "pack",
  "pano",
  "panos",
  "unidad",
  "unidades",
  "con",
  "precorte",
]);

/** Mismo código de barras con otra marca y otro nombre no es el mismo producto. */
export function sameProductIdentity(left: Product, right: Product): boolean {
  const brandA = normalizeQuery(left.brand || "");
  const brandB = normalizeQuery(right.brand || "");
  const nameA = normalizeQuery(left.name);
  const nameB = normalizeQuery(right.name);
  if (!brandA || !brandB || brandA === brandB) return true;
  if (nameA.includes(brandB) || nameB.includes(brandA)) return true;
  const tokens = (name: string, brand: string) =>
    name.split(" ").filter((token) => token.length > 3 && token !== brand && !GENERIC_TOKENS.has(token));
  const shared = tokens(nameA, brandA).filter((token) => tokens(nameB, brandB).includes(token));
  return shared.length > 0;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Único lugar que decide qué precio entra a un rango.
 * Un grupo no relacionado no aporta. El outlier de la búsqueda no se hereda:
 * compare lo vuelve a juzgar y lo marca en la oferta.
 */
function inPriceRange(offer: CompareOffer): number | null {
  if (offer.outlier) return null;
  return priceUnlessUnrelated(offer.product);
}

function leafCategory(product: Product): string {
  let leaf = "";
  for (const category of product.categories ?? []) {
    const parts = category.split("/").map((part) => part.trim().toLowerCase()).filter(Boolean);
    const last = parts[parts.length - 1];
    if (last && last.length > leaf.length) leaf = last;
  }
  return leaf;
}

/**
 * Un grupo de una sola oferta no se juzga contra sí mismo. Si hay al menos tres
 * grupos del mismo tipo (mismo producto, misma hoja de categoría, misma unidad),
 * el que se va de la mediana sí es outlier.
 */
function markCrossGroupOutliers(groups: CompareGroup[]): void {
  const buckets = new Map<string, CompareGroup[]>();
  for (const group of groups) {
    if (group.offers.every((offer) => offer.product.unrelated)) continue;
    const priced = group.offers.filter((offer) => usablePrice(offer) && !offer.product.unrelated);
    if (!priced.length || !group.comparableUnit) continue;
    const sample = priced[0].product;
    const key = [group.comparableUnit, productHead(sample) ?? "", productSubtype(sample.name), leafCategory(sample)].join("|");
    const list = buckets.get(key) ?? [];
    list.push(group);
    buckets.set(key, list);
  }
  for (const bucket of buckets.values()) {
    if (bucket.length < 3) continue;
    const values = bucket.map((group) => {
      const offer = group.offers.find((item) => usablePrice(item) && !item.product.unrelated);
      return offer ? offerValue(offer, group.comparableUnit) : Number.POSITIVE_INFINITY;
    });
    const mid = median(values.filter((value) => Number.isFinite(value)));
    if (!(mid > 0)) continue;
    bucket.forEach((group, index) => {
      if (!farFromMedian(values[index], mid)) return;
      const own = group.offers.filter((item) => usablePrice(item) && !item.product.unrelated);
      if (own.length >= 3) {
        const ownValues = own.map((offer) => offerValue(offer, group.comparableUnit));
        const ownMid = median(ownValues);
        if (ownMid > 0 && ownValues.every((value) => !farFromMedian(value, ownMid))) return;
      }
      const alert = `Outlier: precio ${round2(values[index])} alejado de la mediana de grupos comparables (${round2(mid)}), más de 3 veces o menos de un tercio.`;
      for (const offer of group.offers.filter((item) => usablePrice(item) && !item.product.unrelated)) {
        offer.outlier = true;
        offer.alert = alert;
      }
      group.alerts.push(alert);
    });
  }
}

function publishGroupRange(group: CompareGroup): void {
  const unrelatedGroup = group.offers.length > 0 && group.offers.every((offer) => offer.product.unrelated);
  if (unrelatedGroup) {
    group.priceRange = null;
    delete group.cheapest;
    return;
  }
  const eligible = group.offers.filter((offer) => usablePrice(offer) && !offer.outlier && !offer.product.unrelated);
  const ranked = eligible.slice().sort((a, b) => offerValue(a, group.comparableUnit) - offerValue(b, group.comparableUnit));
  group.priceRange = priceSpan(group.offers.map(inPriceRange));
  const best = ranked[0];
  if (best && best.product.price != null) {
    group.cheapest = {
      store: best.store,
      price: best.product.price,
      ...(group.comparableUnit && best.product.unit
        ? { unitPrice: offerValue(best, group.comparableUnit), unit: group.comparableUnit }
        : {}),
    };
  }
}

function markOutliers(group: CompareGroup): void {
  const pool = group.offers.filter((offer) => usablePrice(offer) && !offer.product.unrelated);
  if (pool.length < 3) return;
  const values = pool.map((offer) => offerValue(offer, group.comparableUnit));
  const mid = median(values);
  if (!(mid > 0)) return;
  for (const offer of pool) {
    const value = offerValue(offer, group.comparableUnit);
    if (farFromMedian(value, mid)) {
      const alert = `Outlier: precio ${round2(value)} alejado de la mediana del grupo (${round2(mid)}), más de 3 veces o menos de un tercio.`;
      offer.outlier = true;
      offer.alert = alert;
      group.alerts.push(`${offer.storeName}: ${alert}`);
    }
  }
}

export function groupOffers(results: SearchResult[]): CompareGroup[] {
  const byKey = new Map<string, CompareGroup>();
  const loose: CompareGroup[] = [];
  for (const result of results) {
    for (const product of result.products) {
      const offer: CompareOffer = { store: result.store, storeName: result.storeName, product };
      const ean = normalizeEan(product.ean);
      if (!ean) {
        loose.push({
          ean: null,
          name: product.name,
          offers: [offer],
          comparableUnit: product.unit?.unit ?? null,
          alerts: [...(product.alerts ?? [])],
        });
        continue;
      }
      const clusters = [...byKey.values()].filter((group) => group.ean === ean);
      const match = clusters.find((group) => sameProductIdentity(group.offers[0].product, product));
      if (match) match.offers.push(offer);
      else {
        byKey.set(`${ean}:${byKey.size}`, {
          ean,
          name: product.name,
          offers: [offer],
          comparableUnit: null,
          alerts: [...(product.alerts ?? [])],
        });
      }
    }
  }
  const eanCounts = new Map<string, number>();
  for (const group of byKey.values()) {
    if (!group.ean) continue;
    eanCounts.set(group.ean, (eanCounts.get(group.ean) ?? 0) + 1);
  }
  for (const group of byKey.values()) {
    if (group.ean && (eanCounts.get(group.ean) ?? 0) > 1) {
      group.alerts.push(
        `El EAN ${group.ean} figura en productos de otra marca. No se agrupan: el nombre no coincide.`,
      );
    }
  }
  const groups = [...byKey.values(), ...loose];
  for (const group of groups) {
    if (group.ean) applySizeConsensus(group);
    if (group.ean) {
      const deciding = decidingOffers(group.offers);
      const unit = sharedUnit(deciding);
      if (unit && packsAgree(deciding, unit) && unit !== "un") {
        group.comparableUnit = unit;
      } else if (unit === "un" && packsAgree(deciding, unit)) {
        group.comparableUnit = "un";
      } else if (everyOfferHasRollPrice(deciding)) {
        group.comparableUnit = "un";
        group.alerts.push(
          "Se compara el precio por rollo. No hay metros equivalentes en todas las cadenas, así que no es una comparación metro a metro.",
        );
      } else if (unit && !packsAgree(deciding, unit)) {
        group.comparableUnit = null;
        group.alerts.push("El contenido declarado no coincide entre cadenas; se compara el precio del paquete.");
      } else if (!unit) {
        const kinds = [...new Set(deciding.map((offer) => offer.product.unit?.unit).filter((kind): kind is BaseUnit => kind != null))];
        group.comparableUnit = null;
        group.alerts.push(
          kinds.length > 1
            ? `Las cadenas declaran unidades distintas (${kinds.join(" y ")}). No se compara el precio por unidad.`
            : "No hay una unidad en común para este EAN. No se compara el precio por unidad.",
        );
      } else {
        group.comparableUnit = unit;
      }
    }
    for (const offer of group.offers) {
      if (!offer.product.available && !offer.alert) {
        offer.alert = "Sin stock";
        group.alerts.push(`${offer.storeName}: sin stock`);
      }
    }
    group.offers = group.offers
      .slice()
      .sort((a, b) => offerValue(a, group.comparableUnit) - offerValue(b, group.comparableUnit));
    markOutliers(group);
  }
  markCrossGroupOutliers(groups);
  for (const group of groups) publishGroupRange(group);
  groups.sort((a, b) => {
    const aOff = a.offers.every((offer) => offer.product.unrelated) ? 1 : 0;
    const bOff = b.offers.every((offer) => offer.product.unrelated) ? 1 : 0;
    if (aOff !== bOff) return aOff - bOff;
    const aKey = a.cheapest?.unitPrice ?? a.cheapest?.price ?? Number.POSITIVE_INFINITY;
    const bKey = b.cheapest?.unitPrice ?? b.cheapest?.price ?? Number.POSITIVE_INFINITY;
    return aKey - bKey;
  });
  return groups;
}

const MAX_EAN_BACKFILL = 12;

export async function compareSearch(
  stores: StoreAdapter[],
  query: string,
  ctx: StoreContext,
): Promise<{
  query: string;
  postalCode: string;
  groups: CompareGroup[];
  sameProduct: CompareGroup[];
  errors: Array<{ store: string; message: string }>;
  notes: string[];
  priceRange: SetPriceRange | null;
}> {
  const postalCode = normalizePostal(ctx.postalCode);
  const results: SearchResult[] = [];
  const errors: Array<{ store: string; message: string }> = [];
  await Promise.all(
    stores.map(async (store) => {
      try {
        results.push(await store.search(query, { ...ctx, postalCode, limit: ctx.limit ?? 5 }));
      } catch (error) {
        errors.push({ store: store.id, message: error instanceof Error ? error.message : "error" });
      }
    }),
  );
  await backfillByEan(stores, results, errors, query, { ...ctx, postalCode });
  enrichComparedProducts(results);
  for (const result of results) {
    result.products = applyQueryRelevance(query, result.products);
  }
  const groups = groupOffers(results);
  const fallbackNotes = results
    .filter((result) => result.matchedVia === "brand" || result.matchedVia === "variant")
    .map((result) =>
      result.matchedVia === "brand"
        ? `${result.storeName}: sin resultados para "${query}". Resultados por marcas (${result.fallbackQuery}).`
        : `${result.storeName}: sin resultados para "${query}". Se usó "${result.fallbackQuery}".`,
    );
  const sameProduct = groups.filter((group) => group.ean && new Set(group.offers.map((offer) => offer.store)).size >= 2);
  const priceRange = priceSpan(groups.flatMap((group) => group.offers.map(inPriceRange)));
  return {
    query,
    postalCode,
    groups,
    sameProduct,
    errors,
    priceRange,
    notes: [
      ...fallbackNotes,
      "El emparejamiento es por EAN. Si un EAN aparece en alguna cadena y no entró en el top de otra, se busca por EAN y se muestra igual, con sin stock si no se puede comprar.",
      "El precio por kg, litro, metro o unidad se usa cuando todas las ofertas del grupo declaran la misma unidad. Si el nombre trae metros, rollos, g, kg, ml, l o cc y el catálogo no trae unidad, se parsea del nombre.",
      "Las promos de cantidad no se acumulan: el precio efectivo es el de la mejor promo sola. Los banners (Hasta N% off, Cyber Monday) y los descuentos de tarjeta no bajan ese precio.",
      "Si el precio de lista es mayor que el de venta y no hay otra promo que lo explique, se agrega una promo precio_rebajado.",
      "Un precio por unidad a más de 3 veces la mediana del grupo, o a menos de un tercio, se marca como outlier y sale del rango. El precio publicado no cambia.",
    ],
  };
}

async function backfillByEan(
  stores: StoreAdapter[],
  results: SearchResult[],
  errors: Array<{ store: string; message: string }>,
  query: string,
  ctx: StoreContext,
): Promise<void> {
  const eans: string[] = [];
  const seen = new Set<string>();
  for (const result of results) {
    for (const product of result.products) {
      const ean = normalizeEan(product.ean);
      if (!ean || seen.has(ean)) continue;
      seen.add(ean);
      eans.push(ean);
      if (eans.length >= MAX_EAN_BACKFILL) break;
    }
    if (eans.length >= MAX_EAN_BACKFILL) break;
  }
  if (!eans.length) return;
  await Promise.all(
    stores.map(async (store) => {
      let bucket = results.find((result) => result.store === store.id);
      const have = new Set(
        (bucket?.products ?? []).map((product) => normalizeEan(product.ean)).filter((ean): ean is string => ean != null),
      );
      const missing = eans.filter((ean) => !have.has(ean));
      if (!missing.length) return;
      for (const ean of missing) {
        try {
          const product = await store.getProduct(ean, ctx);
          if (!product || normalizeEan(product.ean) !== ean) continue;
          const alerts = [...(product.alerts ?? [])];
          if (!product.available && !alerts.some((alert) => /sin stock/i.test(alert))) alerts.push("Sin stock");
          alerts.push("Completado por EAN: no estaba en el top de la búsqueda.");
          const filled: Product = { ...product, alerts };
          if (!bucket) {
            bucket = {
              store: store.id,
              storeName: store.name,
              query,
              products: [],
              postalCode: ctx.postalCode,
              note: "La búsqueda no devolvió este EAN; se completó por código de barras.",
            };
            results.push(bucket);
          }
          bucket.products.push(filled);
        } catch (error) {
          errors.push({
            store: store.id,
            message: error instanceof Error ? error.message : "error",
          });
        }
      }
    }),
  );
}
