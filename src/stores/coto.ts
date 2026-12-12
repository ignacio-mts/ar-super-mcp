import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyQueryRelevance, markUnitPriceOutliers, normalizeQuery, priceUnlessUnrelated, searchWithFallback } from "../core/fallback.js";
import { httpClient } from "../core/http.js";
import {
  detachedMassCount,
  isPlaceholderMeasure,
  nameSaysApproximate,
  parsePackSize,
  priceSpan,
  publishPrice,
  round2,
  sanePackUnit,
  unitPriceFromFormat,
  unitPriceFromPack,
  unitPricePerKilo,
} from "../core/money.js";
import { bestEffectivePrice, promosFromCoto } from "../core/promos.js";
import { equalsPackTotal, preferExplicitName } from "../core/offer-unit.js";
import { resolveSpecs, specSheetFromCoto, unitFromSpecs } from "../core/specs.js";
import type { LocationOption, Product, SearchResult, StoreAdapter, StoreContext } from "../core/types.js";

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

function padStore(storeId: string | undefined): string {
  const digits = String(storeId || DEFAULT_STORE).replace(/\D/g, "") || DEFAULT_STORE;
  return digits.padStart(3, "0");
}

function num(value: unknown): number | undefined {
  if (value == null || value === "") return undefined;
  const parsed = typeof value === "number" ? value : Number(String(value).replace(",", "."));
  return Number.isFinite(parsed) ? parsed : undefined;
}

export function mapCotoHit(hit: CotoHit, storeId: string): Product | null {
  const data = hit.data || {};
  const name = String(hit.value || data.sku_display_name || data.sku_description || "");
  if (!name) return null;
  const prices = Array.isArray(data.price) ? (data.price as Record<string, unknown>[]) : [];
  const selected =
    prices.find((price) => padStore(String(price.store || "")) === padStore(storeId)) ||
    prices.find((price) => padStore(String(price.store || "")) === "200") ||
    prices[0];
  const shelf = num(selected?.listPrice) ?? num(data.product_list_price) ?? 0;
  const list = num(data.product_list_price) ?? shelf;
  const availabilityRaw = data.store_availability;
  const availabilityKnown = Array.isArray(availabilityRaw);
  const availableIds = availabilityKnown ? availabilityRaw.map((id) => padStore(String(id))) : [];
  const selectedStore = padStore(storeId);
  const available = availabilityKnown ? availableIds.includes(selectedStore) : shelf > 0;
  const tax = num(selected?.priceWithoutTax);
  const priceReliable = available || (tax != null && tax > 0);
  const ean = data.product_main_ean ? String(data.product_main_ean) : undefined;
  const plu = data.sku_plu != null ? String(data.sku_plu) : "";
  const id = data.id ? String(data.id) : plu ? `prod${plu.padStart(8, "0")}` : name;
  const skuId = data.sku_id ? String(data.sku_id) : plu;
  const formatQty = num(data.product_format_quantity);
  const price = round2(shelf);
  const specSheet = specSheetFromCoto(data);
  const brand = data.product_brand ? String(data.product_brand) : undefined;
  const specs = resolveSpecs({ store: "coto", name, brand, ean, sheet: specSheet });
  const publishedPreview = available ? publishPrice(price) : null;
  const fromFormat = unitPriceFromFormat(data.product_format ? String(data.product_format) : undefined, formatQty, publishedPreview ?? 0);
  const formatUnit = fromFormat && isPlaceholderMeasure(fromFormat.amount, fromFormat.unit, name) ? undefined : fromFormat;
  let parsedUnit =
    publishedPreview == null
      ? undefined
      : nameSaysApproximate(name)
        ? unitPricePerKilo(publishedPreview, "nombre:aprox")
        : unitFromSpecs(specs, publishedPreview) || unitPriceFromPack(name, publishedPreview) || formatUnit;
  const times = detachedMassCount(name);
  const named = parsePackSize(name);
  // product_format solo confirma el pack si es N × el peso del nombre. 1 kg no es 0,972 kg.
  if (times && named?.unit === "kg" && formatUnit?.unit === "kg" && equalsPackTotal(formatUnit.amount, named.amount, times)) {
    parsedUnit = { ...formatUnit, confidence: "verified", specSource: "coto:product_format" };
  }
  if (publishedPreview != null) parsedUnit = preferExplicitName(name, publishedPreview, parsedUnit);
  const sane = sanePackUnit({
    name,
    price: publishedPreview ?? 0,
    format: data.product_format ? String(data.product_format) : undefined,
    unit: parsedUnit,
  });
  const unit = publishedPreview != null ? sane.unit : undefined;
  if (unit?.unit === "l" && unit.specSource === "coto:product_format") {
    specs.liters = { value: unit.amount, confidence: "verified", specSource: unit.specSource };
  }
  if (unit?.unit === "kg" && unit.specSource === "nombre:aprox") {
    specs.kilograms = { value: unit.amount, confidence: unit.confidence || "inferred", specSource: unit.specSource };
  } else if (!unit && parsedUnit?.unit === "kg") {
    delete specs.kilograms;
  }
  const categories = categoriesFromCoto(data);
  const promos = promosFromCoto(data, price);
  const alerts: string[] = [];
  if (availabilityKnown && !available) alerts.push("Sin stock en la sucursal de precios.");
  if (!priceReliable) {
    alerts.push("Precio indexado sin confirmar: no hay precio sin impuestos ni stock en la sucursal.");
  }
  if (publishedPreview != null && sane.alert) alerts.push(sane.alert);
  if (publishedPreview != null && !unit && formatUnit == null && fromFormat && isPlaceholderMeasure(fromFormat.amount, fromFormat.unit, name)) {
    alerts.push("La ficha dice 1 kg pero el nombre no trae un tamaño. No se compara por kilo.");
  }
  const published = publishedPreview;
  return {
    store: "coto",
    id,
    skuId,
    name,
    brand,
    ean: ean && ean !== "null" ? ean : undefined,
    url: cotoUrl(data, selectedStore, plu),
    imageUrl: data.image_url ? String(data.image_url) : undefined,
    price: published,
    listPrice: published == null ? null : round2(Math.max(list, shelf)),
    currency: "ARS",
    priceSource: {
      source: "constructor",
      sellingPrice: price,
      offerPrice: price,
      ...(Number.isFinite(list) ? { offerListPrice: round2(list), listPrice: round2(Math.max(list, shelf)) } : {}),
    },
    priceRange: {
      sellingPrice: { lowPrice: price, highPrice: price },
      listPrice: { lowPrice: round2(Math.max(list, shelf)), highPrice: round2(Math.max(list, shelf)) },
    },
    specs,
    specSheet,
    ...(categories?.length ? { categories } : {}),
    available,
    ...(availabilityKnown && !available ? { stock: 0 } : {}),
    stockReliable: availabilityKnown && !available,
    priceReliable,
    unit,
    promos,
    ...(published != null ? { bestEffectivePrice: bestEffectivePrice(price, promos) } : {}),
    ...(alerts.length ? { alerts } : {}),
    pricingStoreId: selectedStore,
    availableStoreIds: availableIds.slice(0, 40),
  };
}

/** El árbol de Constructor: path_list más el nombre del grupo. Se salta la raíz "Categorias". */
function categoriesFromCoto(data: Record<string, unknown>): string[] | undefined {
  const groups = Array.isArray(data.groups) ? (data.groups as Record<string, unknown>[]) : [];
  const paths: string[] = [];
  for (const group of groups) {
    const list = Array.isArray(group.path_list) ? (group.path_list as Record<string, unknown>[]) : [];
    const names = list
      .map((node) => String(node.display_name || "").trim())
      .filter((name) => name && normalizeQuery(name) !== "categorias");
    const own = String(group.display_name || "").trim();
    if (own && normalizeQuery(own) !== "categorias" && normalizeQuery(names[names.length - 1] || "") !== normalizeQuery(own)) {
      names.push(own);
    }
    if (names.length) paths.push(`/${names.join("/")}/`);
  }
  if (!paths.length) return undefined;
  paths.sort((a, b) => b.length - a.length);
  return paths;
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
    "El catálogo sale de la búsqueda pública de Constructor.io que usa el sitio. El carrito de Coto y el checkout piden login en cotodigital: este servidor arma un carrito local y devuelve links a cada producto. La sucursal de precios por defecto es 200. Los nombres del directorio de sucursales no traen ese código numérico.";

  async search(query: string, ctx: StoreContext): Promise<SearchResult> {
    const storeId = padStore(ctx.storeId);
    const limit = clamp(ctx.limit);
    const found = await searchWithFallback(query, limit, async (text, count) => {
      const page = new URL(`https://ac.cnstrc.com/search/${encodeURIComponent(text)}`);
      page.searchParams.set("key", CONSTRUCTOR_KEY);
      page.searchParams.set("num_results_per_page", String(count));
      const hits = await constructorGet(page);
      return hits.map((hit) => mapCotoHit(hit, storeId)).filter((product): product is Product => product != null);
    });
    let products = found.products;
    if (ctx.sort === "price_asc") products = [...products].sort((a, b) => (a.price ?? 0) - (b.price ?? 0));
    if (ctx.sort === "price_desc") products = [...products].sort((a, b) => (b.price ?? 0) - (a.price ?? 0));
    products = markUnitPriceOutliers(applyQueryRelevance(query, products), query);
    const via =
      found.matchedVia === "brand"
        ? ` Sin resultados para "${query}". Se buscaron marcas de la categoría: ${found.fallbackQuery}.`
        : found.matchedVia === "variant"
          ? ` Sin resultados para "${query}". Se usó "${found.fallbackQuery}".`
          : "";
    return {
      store: this.id,
      storeName: this.name,
      query,
      products,
      priceRange: priceSpan(products.map((product) => (product.outlier ? null : priceUnlessUnrelated(product)))),
      pricingStoreId: storeId,
      matchedVia: found.matchedVia,
      ...(found.fallbackQuery ? { fallbackQuery: found.fallbackQuery } : {}),
      note: `Precios de la sucursal ${storeId}. El carrito online de Coto no se puede llenar sin login.${via}`,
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
    const branches = loadBranches().map((branch) => ({
      id: slug(branch.name),
      name: branch.name,
      kind: "branch" as const,
      address: branch.address,
      city: branch.city,
      note: "Directorio público del sitio. No es el código numérico de precios.",
    }));
    return [
      {
        id: storeId,
        name: `Sucursal de precios ${storeId}`,
        kind: "pricing_store",
        note: "Código que usa el catálogo para el precio. 200 es el default de Coto Digital. Pasalo en store_id.",
      },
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

function clamp(limit: number | undefined): number {
  if (!limit || !Number.isFinite(limit)) return 8;
  return Math.max(1, Math.min(24, Math.trunc(limit)));
}

export function createCotoStore(): StoreAdapter {
  return new CotoStore();
}
