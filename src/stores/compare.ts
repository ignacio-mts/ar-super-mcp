import { normalizePostal } from "../core/money.js";
import type { Product, SearchResult, StoreAdapter, StoreContext } from "../core/types.js";

export interface CompareOffer {
  store: string;
  storeName: string;
  product: Product;
}

export interface CompareGroup {
  ean: string | null;
  name: string;
  offers: CompareOffer[];
  comparableUnit: "kg" | "l" | null;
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

function comparableUnit(offers: CompareOffer[]): "kg" | "l" | null {
  const units = offers.map((offer) => offer.product.unit?.unit).filter((unit): unit is "kg" | "l" => unit === "kg" || unit === "l");
  if (units.length !== offers.length) return null;
  return units.every((unit) => unit === units[0]) ? units[0] : null;
}

function sortKey(offer: CompareOffer, unit: "kg" | "l" | null): number {
  if (unit && offer.product.unit?.unit === unit) return offer.product.unit.pricePerUnit;
  return offer.product.price;
}

export function groupOffers(results: SearchResult[]): CompareGroup[] {
  const byEan = new Map<string, CompareGroup>();
  const loose: CompareGroup[] = [];
  for (const result of results) {
    for (const product of result.products) {
      const offer: CompareOffer = { store: result.store, storeName: result.storeName, product };
      const ean = normalizeEan(product.ean);
      if (!ean) {
        loose.push({ ean: null, name: product.name, offers: [offer], comparableUnit: product.unit?.unit === "un" ? null : (product.unit?.unit ?? null) });
        continue;
      }
      const existing = byEan.get(ean);
      if (existing) existing.offers.push(offer);
      else byEan.set(ean, { ean, name: product.name, offers: [offer], comparableUnit: null });
    }
  }
  const groups = [...byEan.values(), ...loose];
  for (const group of groups) {
    if (group.ean) group.comparableUnit = comparableUnit(group.offers);
    const pool = group.offers.filter((offer) => offer.product.available);
    const ranked = (pool.length ? pool : group.offers).slice().sort((a, b) => sortKey(a, group.comparableUnit) - sortKey(b, group.comparableUnit));
    group.offers = group.offers.slice().sort((a, b) => sortKey(a, group.comparableUnit) - sortKey(b, group.comparableUnit));
    const best = ranked[0];
    if (best) {
      group.cheapest = {
        store: best.store,
        price: best.product.price,
        ...(group.comparableUnit && best.product.unit
          ? { unitPrice: best.product.unit.pricePerUnit, unit: best.product.unit.unit }
          : {}),
      };
    }
  }
  groups.sort((a, b) => {
    const aKey = a.cheapest?.unitPrice ?? a.cheapest?.price ?? Number.POSITIVE_INFINITY;
    const bKey = b.cheapest?.unitPrice ?? b.cheapest?.price ?? Number.POSITIVE_INFINITY;
    return aKey - bKey;
  });
  return groups;
}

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
  const groups = groupOffers(results);
  const sameProduct = groups.filter((group) => group.ean && new Set(group.offers.map((offer) => offer.store)).size >= 2);
  return {
    query,
    postalCode,
    groups,
    sameProduct,
    errors,
    notes: [
      "El emparejamiento es por EAN. Sin código de barras el producto queda suelto y no se compara contra otra cadena.",
      "El precio por kg o litro se usa solo cuando todas las ofertas del grupo declaran la misma unidad.",
      "Las promos de tarjeta o 2x1 no bajan el precio de góndola salvo que la cadena ya publique el precio promocional.",
    ],
  };
}
