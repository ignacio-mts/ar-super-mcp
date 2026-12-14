import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  cotoFallbackWarning,
  cotoMissingStoreWarning,
  cotoPostalNote,
  cotoStoreFallbacksFromEnv,
  loadCotoPricing,
  padCotoStore,
} from "../core/coto-location.js";
import { httpClient } from "../core/http.js";
import { normalizePostal, priceSpan, publishPrice, round2 } from "../core/money.js";
import { nameSizeFields } from "../core/name-size.js";
import { withQueryWordFallback } from "../core/query-words.js";
import { promosFromCoto } from "../core/promos.js";
import type { LocationOption, PriceSource, Product, SearchResult, SiteRaw, StoreAdapter, StoreContext } from "../core/types.js";

// Clave pública del frontend de coto.com.ar (Constructor.io). Viaja en claro en el sitio. No es una credencial.
const CONSTRUCTOR_KEY = process.env.COTO_CONSTRUCTOR_KEY || "key_r6xzz4IAoTWcipni";
const DEFAULT_STORE = process.env.COTO_STORE_ID || "200";
const ORIGIN = {
  Origin: "https://www.coto.com.ar",
  Referer: "https://www.coto.com.ar/",
};

interface CotoBranch {
  id: string;
  name: string;
  address: string;
  city: string;
}

interface CotoHit {
  value?: string;
  data?: Record<string, unknown>;
}

function loadBranches(): CotoBranch[] {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [join(here, "../data/coto-branches.json"), join(here, "../../src/data/coto-branches.json")];
  for (const path of candidates) {
    if (existsSync(path)) return JSON.parse(readFileSync(path, "utf8")) as CotoBranch[];
  }
  return [];
}

export function padStore(storeId: string | undefined): string {
  const digits = String(storeId || DEFAULT_STORE).replace(/\D/g, "") || DEFAULT_STORE;
  return digits.padStart(3, "0");
}

function num(value: unknown): number | undefined {
  if (value == null || value === "") return undefined;
  const parsed = typeof value === "number" ? value : Number(String(value).replace(",", "."));
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** Precio de la sucursal pedida. No se reemplaza por otra sucursal si esa no está. */
export function readCotoShelf(
  data: Record<string, unknown>,
  storeId: string,
): { price: number | null; listPrice: number | null; priceSource?: PriceSource } {
  const prices = Array.isArray(data.price) ? (data.price as Record<string, unknown>[]) : [];
  const selected = prices.find((price) => padStore(String(price.store || "")) === padStore(storeId));
  const shelf = selected ? num(selected.listPrice) : undefined;
  const list = num(data.product_list_price);
  const selling = shelf != null ? round2(shelf) : undefined;
  const listed = list != null ? round2(list) : undefined;
  if (selling == null && listed == null) return { price: null, listPrice: null };
  return {
    price: publishPrice(selling ?? 0),
    listPrice: publishPrice(listed ?? selling ?? 0),
    priceSource: {
      source: "constructor",
      ...(selling != null && selling > 0 ? { sellingPrice: selling, offerPrice: selling } : {}),
      ...(listed != null && listed > 0 ? { listPrice: listed, offerListPrice: listed } : {}),
    },
  };
}

function cotoRaw(data: Record<string, unknown>, selected: Record<string, unknown> | undefined): SiteRaw {
  const raw: SiteRaw = {};
  if (data.product_format) raw.productFormat = String(data.product_format);
  const quantity = num(data.product_format_quantity);
  if (quantity != null) raw.productFormatQuantity = quantity;
  const formatPrice = selected ? num(selected.formatPrice) : undefined;
  if (formatPrice != null) raw.formatPrice = round2(formatPrice);
  return raw;
}

export function mapCotoHit(hit: CotoHit, storeId: string): Product | null {
  const data = hit.data || {};
  const name = String(hit.value || data.sku_display_name || data.sku_description || "");
  if (!name) return null;
  const prices = Array.isArray(data.price) ? (data.price as Record<string, unknown>[]) : [];
  const selected = prices.find((price) => padStore(String(price.store || "")) === padStore(storeId));
  const shelf = readCotoShelf(data, storeId);
  const availabilityRaw = data.store_availability;
  const availabilityKnown = Array.isArray(availabilityRaw);
  const availableIds = availabilityKnown ? availabilityRaw.map((id) => padStore(String(id))) : [];
  const selectedStore = padStore(storeId);
  const available = availabilityKnown ? availableIds.includes(selectedStore) : (shelf.price ?? 0) > 0;
  const ean = data.product_main_ean ? String(data.product_main_ean) : undefined;
  const plu = data.sku_plu != null ? String(data.sku_plu) : "";
  const id = data.id ? String(data.id) : plu ? `prod${plu.padStart(8, "0")}` : name;
  const skuId = data.sku_id ? String(data.sku_id) : plu;
  const raw = cotoRaw(data, selected);
  const sized = nameSizeFields(name, shelf.price);
  return {
    store: "coto",
    id,
    skuId,
    name,
    brand: data.product_brand ? String(data.product_brand) : undefined,
    ean: ean && ean !== "null" ? ean : undefined,
    url: cotoUrl(data, selectedStore, plu),
    imageUrl: data.image_url ? String(data.image_url) : undefined,
    price: shelf.price,
    listPrice: shelf.listPrice,
    currency: "ARS",
    ...(shelf.priceSource ? { priceSource: shelf.priceSource } : {}),
    ...(Object.keys(raw).length ? { raw } : {}),
    ...sized,
    available,
    ...(availabilityKnown && !available ? { stock: 0 } : {}),
    stockReliable: availabilityKnown,
    promos: promosFromCoto(data, shelf.price ?? undefined),
    pricingStoreId: selectedStore,
    availableStoreIds: availableIds,
  };
}

function cotoUrl(data: Record<string, unknown>, storeId: string, plu: string): string {
  const raw = data.url ? String(data.url) : "";
  if (raw) {
    const swapped = raw.replace(/-\d{1,4}$/, `-${storeId}`);
    const path = swapped.startsWith("/") ? swapped : `/${swapped}`;
    return `https://www.coto.com.ar/productos${path.startsWith("/_/") ? path : `/_/${path.replace(/^\//, "")}`}`;
  }
  if (plu) {
    const padded = plu.padStart(8, "0");
    return `https://www.coto.com.ar/productos/_/R-${padded}-${padded}-${storeId}`;
  }
  return "https://www.coto.com.ar/";
}

async function constructorGet(url: URL): Promise<CotoHit[]> {
  const payload = await httpClient().json<{ response?: { results?: CotoHit[]; total_num_results?: number } }>(
    url.toString(),
    { headers: ORIGIN },
  );
  return payload.response?.results || [];
}

export class CotoStore implements StoreAdapter {
  readonly id = "coto";
  readonly name = "Coto Digital";
  readonly homepage = "https://www.coto.com.ar";
  readonly loginRequiredToBuildCart = false;
  readonly loginRequiredToPay = true;
  readonly limitations =
    "El catálogo sale de la búsqueda pública de Constructor.io que usa el sitio. El precio es el listPrice de la sucursal pedida: si esa sucursal no está en el payload, el precio queda null. La sucursal física de Merlo es 208 y el 2026-12-13 no estaba en ese catálogo; el default online es 200. El carrito de Coto pide login: este servidor arma un carrito local y devuelve el link de cada producto.";

  async search(query: string, ctx: StoreContext): Promise<SearchResult> {
    const found = await this.searchOnce(query, ctx);
    return withQueryWordFallback(query, found, (next) => this.searchOnce(next, ctx));
  }

  private async searchOnce(query: string, ctx: StoreContext): Promise<SearchResult> {
    const requested = padStore(ctx.storeId);
    const limit = clamp(ctx.limit);
    const page = new URL(`https://ac.cnstrc.com/search/${encodeURIComponent(query)}`);
    page.searchParams.set("key", CONSTRUCTOR_KEY);
    page.searchParams.set("num_results_per_page", String(limit));
    const hits = await constructorGet(page);
    const ranked = (products: Product[]) => {
      if (ctx.sort === "price_asc") return [...products].sort((a, b) => (a.price ?? 0) - (b.price ?? 0));
      if (ctx.sort === "price_desc") return [...products].sort((a, b) => (b.price ?? 0) - (a.price ?? 0));
      return products;
    };
    let storeId = requested;
    let products = ranked(hits.map((hit) => mapCotoHit(hit, storeId)).filter((product): product is Product => product != null));
    let locationWarning: string | undefined;
    let coverage: SearchResult["coverage"];
    if (!cotoHasShelf(products)) {
      const fallbacks = [...(ctx.fallbackStoreIds ?? cotoStoreFallbacksFromEnv())];
      for (const candidate of fallbacks) {
        const nextId = padStore(candidate);
        if (nextId === requested) continue;
        const retry = ranked(hits.map((hit) => mapCotoHit(hit, nextId)).filter((product): product is Product => product != null));
        if (!cotoHasShelf(retry)) continue;
        products = retry;
        storeId = nextId;
        locationWarning = cotoFallbackWarning(requested, nextId);
        coverage = { requestedStoreId: requested, usedStoreId: nextId, reason: locationWarning };
        break;
      }
      if (!coverage) locationWarning = cotoMissingStoreWarning(requested);
    }
    const hint = cotoPostalNote(ctx.postalCode, storeId);
    const note = [
      `Precios de la sucursal ${storeId}, copiados del listPrice de esa sucursal. El carrito online de Coto no se puede llenar sin login.`,
      hint,
      locationWarning,
    ]
      .filter(Boolean)
      .join(" ");
    return {
      store: this.id,
      storeName: this.name,
      query,
      products,
      priceRange: priceSpan(products.map((product) => product.price)),
      pricingStoreId: storeId,
      ...(ctx.postalCode ? { postalCode: normalizePostal(ctx.postalCode) } : {}),
      ...(locationWarning ? { locationWarning } : {}),
      ...(coverage ? { coverage } : {}),
      note,
    };
  }

  async getProduct(id: string, ctx: StoreContext): Promise<Product | null> {
    const storeId = padStore(ctx.storeId);
    const trimmed = id.trim();
    const prodId = /^sku/i.test(trimmed) ? `prod${trimmed.slice(3)}` : trimmed;
    if (/^prod\d+$/i.test(prodId)) {
      const url = new URL("https://ac.cnstrc.com/browse/items");
      url.searchParams.set("key", CONSTRUCTOR_KEY);
      url.searchParams.set("ids", prodId);
      const hits = await constructorGet(url);
      const mapped = hits[0] ? mapCotoHit(hits[0], storeId) : null;
      if (mapped) return mapped;
    }
    const searchUrl = new URL(`https://ac.cnstrc.com/search/${encodeURIComponent(trimmed)}`);
    searchUrl.searchParams.set("key", CONSTRUCTOR_KEY);
    searchUrl.searchParams.set("num_results_per_page", "8");
    const hits = await constructorGet(searchUrl);
    const products = hits.map((hit) => mapCotoHit(hit, storeId)).filter((product): product is Product => product != null);
    return (
      products.find(
        (product) =>
          product.id === trimmed ||
          product.id === prodId ||
          product.skuId === trimmed ||
          product.ean === trimmed ||
          product.skuId.replace(/\D/g, "") === trimmed.replace(/\D/g, ""),
      ) || null
    );
  }

  async listLocations(ctx: StoreContext): Promise<LocationOption[]> {
    const storeId = padStore(ctx.storeId);
    const file = loadCotoPricing();
    const branches = loadBranches().map((branch) => ({
      id: slug(branch.name),
      name: branch.name,
      kind: "branch" as const,
      address: branch.address,
      city: branch.city,
      note: "Directorio público del sitio. No es el código numérico de precios.",
    }));
    const known = [file.onlineDefault, ...file.stores].map((store) => ({
      id: padCotoStore(store.id),
      name: store.name,
      kind: "pricing_store" as const,
      address: store.address,
      note: store.inOnlineCatalog
        ? store.note || "Código que aparece en el catálogo online."
        : store.note || "Sucursal física sin fila de precio en el catálogo online.",
    }));
    const priced = [file.onlineDefault, ...file.stores].find((store) => padCotoStore(store.id) === storeId);
    const activeNote =
      priced && !priced.inOnlineCatalog
        ? priced.note || cotoMissingStoreWarning(storeId)
        : cotoPostalNote(ctx.postalCode, storeId) ||
          "Código que usa el catálogo para el precio. 200 es el default de Coto Digital. Pasalo en store_id.";
    return [
      {
        id: storeId,
        name: `Sucursal de precios ${storeId}`,
        kind: "pricing_store",
        note: activeNote,
      },
      ...known.filter((store) => store.id !== storeId),
      ...branches,
    ];
  }
}

function slug(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function cotoHasShelf(products: Product[]): boolean {
  return products.some((product) => product.price != null && product.price > 0);
}

function clamp(limit: number | undefined): number {
  if (!limit || !Number.isFinite(limit)) return 8;
  return Math.max(1, Math.min(24, Math.trunc(limit)));
}

export function createCotoStore(): StoreAdapter {
  return new CotoStore();
}
