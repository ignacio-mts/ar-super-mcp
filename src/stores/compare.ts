import { normalizePostal, priceSpan } from "../core/money.js";
import { StoreRequestError } from "../core/http.js";
import type { Product, SearchResult, SetPriceRange, StoreAdapter, StoreContext } from "../core/types.js";

export interface CompareOffer {
  store: string;
  product: Product;
}

export interface CompareGroup {
  ean: string;
  offers: CompareOffer[];
  /** Mínimo y máximo del precio de góndola de las ofertas con este EAN. */
  priceRange: SetPriceRange | null;
}

export interface ChainOutcome {
  store: string;
  storeName: string;
  ok: boolean;
  result?: SearchResult;
  error?: { message: string; status?: number; url?: string };
}

function exactEan(ean: string | undefined): string | null {
  const trimmed = ean?.trim();
  return trimmed ? trimmed : null;
}

/** Agrupa por el EAN tal cual. Sin EAN no entra a un grupo. */
export function groupByEan(results: SearchResult[]): CompareGroup[] {
  const groups = new Map<string, CompareOffer[]>();
  for (const result of results) {
    for (const product of result.products) {
      const ean = exactEan(product.ean);
      if (!ean) continue;
      const bucket = groups.get(ean) || [];
      bucket.push({ store: result.store, product });
      groups.set(ean, bucket);
    }
  }
  return [...groups.entries()]
    .map(([ean, offers]) => ({
      ean,
      offers,
      priceRange: priceSpan(offers.map((offer) => offer.product.price)),
    }))
    .sort((left, right) => left.ean.localeCompare(right.ean));
}

export async function compareSearch(
  stores: StoreAdapter[],
  query: string,
  ctx: StoreContext,
): Promise<{
  query: string;
  postalCode: string;
  chains: ChainOutcome[];
  groups: CompareGroup[];
  locationWarnings: Array<{ store: string; warning: string; postalCode?: string; coverage?: SearchResult["coverage"] }>;
  searchNotes: Array<{ store: string; note: string }>;
  note: string;
}> {
  const postalCode = normalizePostal(ctx.postalCode);
  const chains = await Promise.all(
    stores.map(async (store): Promise<ChainOutcome> => {
      try {
        const result = await store.search(query, { ...ctx, postalCode, limit: ctx.limit ?? 5 });
        return { store: store.id, storeName: store.name, ok: true, result };
      } catch (error) {
        const message = error instanceof Error ? error.message : "error";
        return {
          store: store.id,
          storeName: store.name,
          ok: false,
          error: {
            message,
            ...(error instanceof StoreRequestError ? { status: error.status, url: error.url } : {}),
          },
        };
      }
    }),
  );
  const results = chains.flatMap((chain) => (chain.result ? [chain.result] : []));
  return {
    query,
    postalCode,
    chains,
    groups: groupByEan(results),
    locationWarnings: results.flatMap((result) =>
      result.locationWarning
        ? [
            {
              store: result.store,
              warning: result.locationWarning,
              ...(result.postalCode ? { postalCode: result.postalCode } : {}),
              ...(result.coverage ? { coverage: result.coverage } : {}),
            },
          ]
        : [],
    ),
    searchNotes: results.flatMap((result) => (result.searchNote ? [{ store: result.store, note: result.searchNote }] : [])),
    note: "Cada cadena devuelve lo que respondió el sitio. Los grupos juntan el mismo EAN, carácter por carácter. Si un precio es comparable, si es un outlier o si el tamaño cierra, lo decide quien llama. locationWarnings avisa cuando el CP no tiene góndola o los precios salieron de otro CP. searchNotes avisa cuando la palabra pedida no estaba en ningún nombre y se publicó otra búsqueda (singular, plural o talco/polvo).",
  };
}
