import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { PoliteClient, withHttpClient } from "../core/http.js";
import { checkSearch, violationKey, type Violation } from "../invariants/check.js";
import type { SearchResult } from "../core/types.js";
import { clearVtexSegmentCache } from "../stores/vtex.js";
import type { StoreAdapter } from "../core/types.js";
import { fixturesDir } from "./paths.js";

export interface TapeEntry {
  method: string;
  url: string;
  status: number;
  body: unknown;
}

export interface ProductSnapshot {
  name: string;
  ean?: string;
  price: number | null;
  listPrice: number | null;
  available: boolean;
  priceSource?: string;
  sizeFromName?: { amount: number; unit: string; count?: number; source: string };
  unitPrice?: { amount: number; unit: string; source: string };
  derivedUnitPrice?: { pricePerUnit: number; unit: string; source: string };
  measurementUnit?: string;
  unitMultiplier?: number;
  precioPorUnd?: string;
  productFormat?: string;
}

export interface FixtureFile {
  id: string;
  store: string;
  query: string;
  limit: number;
  postalCode: string;
  http: TapeEntry[];
  products: ProductSnapshot[];
  priceRange: { minPrice: number; maxPrice: number } | null;
  violations: string[];
  error?: string;
}

const KEEP_PROP = /gramaje|unidad|precio|contenido|rollo|metro|medida/i;
const DROP_OFFER = /installment|delivery|attachment|video|payment|tax|gift/i;

function slimOffer(offer: unknown): unknown {
  if (!offer || typeof offer !== "object") return offer;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(offer as Record<string, unknown>)) {
    if (DROP_OFFER.test(key)) continue;
    out[key] = value;
  }
  return out;
}

function slimVtexProduct(product: Record<string, unknown>): Record<string, unknown> {
  const properties = Array.isArray(product.properties)
    ? product.properties
        .filter((entry) => KEEP_PROP.test(String((entry as { name?: unknown }).name || "")))
        .map((entry) => {
          const row = entry as { name?: unknown; values?: unknown };
          return { name: row.name, values: row.values };
        })
    : undefined;
  const items = Array.isArray(product.items)
    ? product.items.slice(0, 2).map((item) => {
        const row = item as Record<string, unknown>;
        const sellers = Array.isArray(row.sellers) ? row.sellers.slice(0, 1) : [];
        return {
          itemId: row.itemId,
          name: row.name,
          ean: row.ean,
          measurementUnit: row.measurementUnit,
          unitMultiplier: row.unitMultiplier,
          sellers: sellers.map((seller) => {
            const sale = seller as Record<string, unknown>;
            return {
              sellerId: sale.sellerId,
              commertialOffer: slimOffer(sale.commertialOffer),
            };
          }),
        };
      })
    : [];
  const out: Record<string, unknown> = {
    productId: product.productId,
    productName: product.productName,
    brand: product.brand,
    link: product.link,
    categories: product.categories,
    priceRange: product.priceRange,
    items,
  };
  if (properties?.length) out.properties = properties;
  if (product.clusterHighlights) out.clusterHighlights = product.clusterHighlights;
  for (const [key, value] of Object.entries(product)) {
    if (KEEP_PROP.test(key) && !(key in out)) out[key] = value;
  }
  return out;
}

function slimCotoHit(hit: Record<string, unknown>): Record<string, unknown> {
  const data = (hit.data || {}) as Record<string, unknown>;
  const groups = Array.isArray(data.groups)
    ? data.groups.map((group) => {
        const row = group as Record<string, unknown>;
        const path = Array.isArray(row.path_list) ? row.path_list : [];
        return {
          display_name: row.display_name,
          path_list: path.map((node) => {
            const item = node as Record<string, unknown>;
            return { display_name: item.display_name };
          }),
        };
      })
    : [];
  const discounts = Array.isArray(data.discounts)
    ? data.discounts.map((entry) => {
        const row = entry as Record<string, unknown>;
        return {
          takingText: row.takingText,
          discountText: row.discountText,
          discountPrice: row.discountPrice,
          regularPriceText: row.regularPriceText,
          regularPrice: row.regularPrice,
          comments: row.comments,
        };
      })
    : [];
  return {
    value: hit.value,
    data: {
      id: data.id,
      sku_id: data.sku_id,
      sku_plu: data.sku_plu,
      sku_display_name: data.sku_display_name,
      price: data.price,
      store_availability: data.store_availability,
      product_main_ean: data.product_main_ean,
      product_list_price: data.product_list_price,
      product_format: data.product_format,
      product_format_quantity: data.product_format_quantity,
      product_brand: data.product_brand,
      groups,
      url: data.url,
      discounts,
      image_url: data.image_url,
    },
  };
}

export function slimBody(body: unknown): unknown {
  if (Array.isArray(body)) {
    if (body.some((row) => row && typeof row === "object" && "productName" in (row as object))) {
      return body.slice(0, 12).map((row) => slimVtexProduct(row as Record<string, unknown>));
    }
    return body;
  }
  if (!body || typeof body !== "object") return body;
  const record = body as Record<string, unknown>;
  if (Array.isArray(record.products) && record.products.some((row) => row && typeof row === "object" && "productName" in (row as object))) {
    return { products: record.products.slice(0, 12).map((row) => slimVtexProduct(row as Record<string, unknown>)) };
  }
  const response = record.response as { results?: unknown } | undefined;
  if (response && Array.isArray(response.results)) {
    return {
      response: {
        results: response.results.slice(0, 12).map((row) => slimCotoHit(row as Record<string, unknown>)),
      },
    };
  }
  return body;
}

function snapshot(result: SearchResult): ProductSnapshot[] {
  return result.products.map((product) => ({
    name: product.name,
    ...(product.ean ? { ean: product.ean } : {}),
    price: product.price,
    listPrice: product.listPrice,
    available: product.available,
    ...(product.priceSource ? { priceSource: product.priceSource.source } : {}),
    ...(product.sizeFromName
      ? {
          sizeFromName: {
            amount: product.sizeFromName.amount,
            unit: product.sizeFromName.unit,
            ...(product.sizeFromName.count != null ? { count: product.sizeFromName.count } : {}),
            source: product.sizeFromName.source,
          },
        }
      : {}),
    ...(product.unitPrice
      ? { unitPrice: { amount: product.unitPrice.amount, unit: product.unitPrice.unit, source: product.unitPrice.source } }
      : {}),
    ...(product.derivedUnitPrice
      ? {
          derivedUnitPrice: {
            pricePerUnit: product.derivedUnitPrice.pricePerUnit,
            unit: product.derivedUnitPrice.unit,
            source: product.derivedUnitPrice.source,
          },
        }
      : {}),
    ...(product.raw?.measurementUnit ? { measurementUnit: product.raw.measurementUnit } : {}),
    ...(product.raw?.unitMultiplier != null ? { unitMultiplier: product.raw.unitMultiplier } : {}),
    ...(product.raw?.precioPorUnd ? { precioPorUnd: product.raw.precioPorUnd } : {}),
    ...(product.raw?.productFormat ? { productFormat: product.raw.productFormat } : {}),
  }));
}

export function fixturePath(id: string): string {
  return join(fixturesDir(), `${id}.json`);
}

export function readFixture(id: string): FixtureFile {
  return JSON.parse(readFileSync(fixturePath(id), "utf8")) as FixtureFile;
}

export function writeFixture(fixture: FixtureFile): void {
  const path = fixturePath(fixture.id);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(fixture)}\n`);
}

export async function replaySearch(store: StoreAdapter, fixture: FixtureFile): Promise<SearchResult> {
  const tape = fixture.http;
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method || "GET").toUpperCase();
    const hit = tape.find((entry) => entry.method === method && entry.url === url);
    if (!hit) throw new Error(`La cinta ${fixture.id} no tiene ${method} ${url}`);
    return new Response(JSON.stringify(hit.body), {
      status: hit.status,
      headers: { "content-type": "application/json" },
    });
  };
  const client = new PoliteClient({ fetchImpl, minIntervalMs: 0, cacheTtlMs: 0, timeoutMs: 5000 });
  clearVtexSegmentCache();
  return withHttpClient(client, () => store.search(fixture.query, { postalCode: fixture.postalCode, limit: fixture.limit }));
}

export async function recordSearch(store: StoreAdapter, fixture: Omit<FixtureFile, "http" | "products" | "priceRange" | "violations">): Promise<FixtureFile> {
  const http: TapeEntry[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    const method = (init?.method || "GET").toUpperCase();
    const response = await fetch(input, init);
    const text = await response.clone().text();
    let body: unknown = text.slice(0, 180);
    try {
      body = slimBody(JSON.parse(text));
    } catch {
      body = text.slice(0, 180);
    }
    http.push({ method, url, status: response.status, body });
    return new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status: response.status,
      headers: { "content-type": response.headers.get("content-type") || "application/json" },
    });
  };
  const client = new PoliteClient({ fetchImpl, minIntervalMs: 180, cacheTtlMs: 0, timeoutMs: 25_000 });
  clearVtexSegmentCache();
  try {
    const result = await withHttpClient(client, () =>
      store.search(fixture.query, { postalCode: fixture.postalCode, limit: fixture.limit }),
    );
    const violations = checkSearch(result).map(violationKey);
    return {
      ...fixture,
      http,
      products: snapshot(result),
      priceRange: result.priceRange ?? null,
      violations,
    };
  } catch (error) {
    return {
      ...fixture,
      http,
      products: [],
      priceRange: null,
      violations: [],
      error: error instanceof Error ? error.message : "error",
    };
  }
}

export function compareSnapshots(actual: ProductSnapshot[], expected: ProductSnapshot[]): string[] {
  const diffs: string[] = [];
  if (actual.length !== expected.length) diffs.push(`cantidad ${actual.length} contra ${expected.length}`);
  const count = Math.min(actual.length, expected.length);
  for (let i = 0; i < count; i += 1) {
    const left = JSON.stringify(actual[i]);
    const right = JSON.stringify(expected[i]);
    if (left !== right) diffs.push(`${expected[i]?.name}: ${left} != ${right}`);
  }
  return diffs;
}

export function snapshotOf(result: SearchResult): ProductSnapshot[] {
  return snapshot(result);
}

export function keysOf(violations: Violation[]): string[] {
  return violations.map(violationKey).sort();
}
