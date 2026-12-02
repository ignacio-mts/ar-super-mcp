import { httpClient } from "../core/http.js";
import {
  fromCents,
  normalizePostal,
  normalizeShelfPrices,
  round2,
  unitPriceFromFactor,
  unitPriceFromGramaje,
  unitPriceFromPack,
} from "../core/money.js";
import { promosFromVtexProduct } from "../core/promos.js";
import type {
  Cart,
  LocationOption,
  Product,
  RemoteQuote,
  SearchResult,
  SortOrder,
  StoreAdapter,
  StoreContext,
} from "../core/types.js";

export interface VtexConfig {
  id: string;
  name: string;
  baseUrl: string;
  limitations: string;
}

interface Segment {
  token: string;
  channel?: string;
  regionId?: string;
}

const segments = new Map<string, { expires: number; value: Segment | null }>();

function specString(product: Record<string, unknown>, key: string): string | undefined {
  const value = product[key];
  if (Array.isArray(value)) {
    const first = value[0];
    return first == null ? undefined : String(first);
  }
  if (value == null) return undefined;
  return String(value);
}

function decodeSegment(token: string): { channel?: string; regionId?: string } {
  const part = token.split(".")[1];
  if (!part) return {};
  try {
    const json = Buffer.from(part, "base64url").toString("utf8");
    const payload = JSON.parse(json) as { channel?: string; regionId?: string };
    return { channel: payload.channel, regionId: payload.regionId };
  } catch {
    return {};
  }
}

export function mapVtexProduct(
  raw: Record<string, unknown>,
  storeId: string,
  preferredSeller?: string,
): Product | null {
  const items = Array.isArray(raw.items) ? (raw.items as Record<string, unknown>[]) : [];
  const item = items[0];
  if (!item) return null;
  const sellers = Array.isArray(item.sellers) ? (item.sellers as Record<string, unknown>[]) : [];
  const seller =
    sellers.find((entry) => preferredSeller && String(entry.sellerId) === preferredSeller) ||
    sellers.find((entry) => {
      const offer = (entry.commertialOffer || {}) as Record<string, unknown>;
      return Number(offer.AvailableQuantity) > 0 || offer.IsAvailable === true;
    }) ||
    sellers[0];
  if (!seller) return null;
  const offer = (seller.commertialOffer || {}) as Record<string, unknown>;
  const prices = normalizeShelfPrices(Number(offer.Price), Number(offer.ListPrice));
  const stockRaw = Number(offer.AvailableQuantity);
  const stockReliable = Number.isFinite(stockRaw) && stockRaw >= 0 && stockRaw < 9999;
  const available = offer.IsAvailable === false || stockRaw === 0 ? false : prices.price > 0;
  const images = Array.isArray(item.images) ? (item.images as Record<string, unknown>[]) : [];
  const ean = item.ean ? String(item.ean) : undefined;
  const name = String(raw.productName || item.nameComplete || item.name || "");
  const unit =
    unitPriceFromGramaje(
      {
        factor: specString(raw, "Gramaje factor de conversión"),
        consumo: specString(raw, "Gramaje de unidad de consumo"),
        unit: specString(raw, "Gramaje de unidad de medida"),
      },
      prices.price,
    ) ||
    unitPriceFromPack(name, prices.price) ||
    unitPriceFromMeasurement(item, prices.price);
  const promos = promosFromVtexProduct(offer, raw.clusterHighlights);
  return {
    store: storeId,
    id: String(raw.productId || ""),
    skuId: String(item.itemId || ""),
    name,
    brand: raw.brand ? String(raw.brand) : undefined,
    ean: ean && ean !== "null" ? ean : undefined,
    url: String(raw.link || ""),
    imageUrl: images[0]?.imageUrl ? String(images[0].imageUrl) : undefined,
    price: prices.price,
    listPrice: prices.listPrice,
    currency: "ARS",
    available,
    ...(stockReliable ? { stock: stockRaw } : {}),
    stockReliable,
    sellerId: seller.sellerId ? String(seller.sellerId) : undefined,
    sellerName: seller.sellerName ? String(seller.sellerName) : undefined,
    unit,
    promos,
  };
}

function unitPriceFromMeasurement(item: Record<string, unknown>, price: number) {
  const unit = String(item.measurementUnit || "").toLowerCase();
  const multiplier = Number(item.unitMultiplier ?? 1);
  if (!Number.isFinite(multiplier) || multiplier <= 0) return undefined;
  if (unit === "kg") return unitPriceFromFactor(multiplier, "kg", price);
  if (unit === "g" || unit === "gr") return unitPriceFromFactor(multiplier, "g", price);
  if (unit === "l" || unit === "lt") return unitPriceFromFactor(multiplier, "l", price);
  if (unit === "ml") return unitPriceFromFactor(multiplier, "ml", price);
  return undefined;
}

export class VtexStore implements StoreAdapter {
  readonly loginRequiredToBuildCart = false;
  readonly loginRequiredToPay = true;

  constructor(private readonly config: VtexConfig) {}

  get id(): string {
    return this.config.id;
  }

  get name(): string {
    return this.config.name;
  }

  get homepage(): string {
    return this.config.baseUrl;
  }

  get limitations(): string {
    return this.config.limitations;
  }

  async search(query: string, ctx: StoreContext): Promise<SearchResult> {
    const postalCode = normalizePostal(ctx.postalCode);
    const limit = clampLimit(ctx.limit);
    const segment = await this.segment(postalCode);
    const rows = await this.searchPath(query, limit, ctx.sort, segment, ctx.sellerId);
    return {
      store: this.id,
      storeName: this.name,
      query,
      products: rows,
      postalCode,
      note: segment
        ? "Precios con la sesión pública de VTEX para ese código postal."
        : "La sesión por código postal no respondió; los precios son los del canal público por defecto.",
    };
  }

  async getProduct(id: string, ctx: StoreContext): Promise<Product | null> {
    const postalCode = normalizePostal(ctx.postalCode);
    const segment = await this.segment(postalCode);
    const trimmed = id.trim();
    const filters: string[] = [];
    if (/^\d{8,14}$/.test(trimmed)) filters.push(`alternateIds_Ean:${trimmed}`);
    if (/^\d+$/.test(trimmed)) {
      filters.push(`productId:${trimmed}`);
      filters.push(`skuId:${trimmed}`);
    }
    for (const filter of filters) {
      const rows = await this.searchFilter(filter, segment, ctx.sellerId);
      const match = rows.find((product) => product.id === trimmed || product.skuId === trimmed || product.ean === trimmed);
      if (match) return match;
    }
    const fallback = await this.searchPath(trimmed, 8, "relevance", segment, ctx.sellerId);
    return (
      fallback.find((product) => product.id === trimmed || product.skuId === trimmed || product.ean === trimmed) || null
    );
  }

  async listLocations(ctx: StoreContext): Promise<LocationOption[]> {
    const postalCode = normalizePostal(ctx.postalCode);
    const client = httpClient();
    const options: LocationOption[] = [];
    try {
      const address = await client.json<Record<string, unknown>>(
        `${this.config.baseUrl}/api/checkout/pub/postal-code/ARG/${postalCode}`,
      );
      const city = address.city ? String(address.city) : undefined;
      options.push({
        id: postalCode,
        name: city ? `${city} (${postalCode})` : `Código postal ${postalCode}`,
        kind: "postal_code",
        postalCode,
        city,
        note: "Los precios del catálogo se piden con la sesión pública de este CP.",
      });
    } catch {
      options.push({
        id: postalCode,
        name: `Código postal ${postalCode}`,
        kind: "postal_code",
        postalCode,
      });
    }
    try {
      const regions = await client.json<unknown>(
        `${this.config.baseUrl}/api/checkout/pub/regions?country=ARG&postalCode=${postalCode}`,
      );
      if (Array.isArray(regions)) {
        for (const region of regions) {
          const sellers = Array.isArray((region as { sellers?: unknown }).sellers)
            ? ((region as { sellers: Array<{ id?: string; name?: string }> }).sellers)
            : [];
          for (const seller of sellers.slice(0, 25)) {
            if (!seller.id) continue;
            options.push({
              id: String(seller.id),
              name: seller.name || String(seller.id),
              kind: "seller",
              sellerId: String(seller.id),
              postalCode,
            });
          }
        }
      }
    } catch {
      // Jumbo/Disco/Vea a veces rechazan /regions y igual responden la sesión.
    }
    return options;
  }

  async quoteCart(cart: Cart): Promise<RemoteQuote> {
    const postalCode = normalizePostal(cart.postalCode);
    const segment = await this.segment(postalCode);
    const headers = segmentHeaders(segment);
    const messages: string[] = [];
    try {
      let orderForm = cart.remote?.orderFormId
        ? await this.getOrderForm(cart.remote.orderFormId, headers)
        : null;
      if (!orderForm) {
        orderForm = await httpClient().json<Record<string, unknown>>(`${this.config.baseUrl}/api/checkout/pub/orderForm`, {
          headers,
          cacheable: false,
        });
      }
      const orderFormId = String(orderForm.orderFormId || "");
      if (!orderFormId) throw new Error("VTEX no devolvió orderFormId");
      orderForm = await this.syncItems(orderFormId, orderForm, cart, headers);
      messages.push(`Total del orderForm anónimo (CP ${postalCode} en la búsqueda). El envío y el pago se completan en el sitio.`);
      const remoteItems = Array.isArray(orderForm.items) ? (orderForm.items as Record<string, unknown>[]) : [];
      const items = remoteItems.map((item) => ({
        skuId: String(item.id || ""),
        quantity: Number(item.quantity || 0),
        price: fromCents(Number(item.sellingPrice ?? item.price ?? 0)),
        listPrice: fromCents(Number(item.listPrice ?? item.price ?? 0)),
        available: String(item.availability || "available") === "available",
      }));
      const formTotal = fromCents(Number(orderForm.value || 0));
      const linesTotal = round2(items.reduce((sum, item) => sum + item.price * item.quantity, 0));
      const total = formTotal > 0 ? formTotal : linesTotal;
      const formMessages = Array.isArray(orderForm.messages) ? (orderForm.messages as Array<{ text?: string }>) : [];
      for (const message of formMessages) {
        if (message.text) messages.push(String(message.text));
      }
      return {
        orderFormId,
        synced: true,
        total: round2(total),
        checkoutUrl: `${this.config.baseUrl}/checkout/?orderFormId=${orderFormId}#/cart`,
        messages,
        items,
      };
    } catch (error) {
      messages.push(error instanceof Error ? error.message : "No se pudo armar el orderForm");
      return { synced: false, messages, items: [] };
    }
  }

  private async searchPath(
    query: string,
    limit: number,
    sort: SortOrder | undefined,
    segment: Segment | null,
    sellerId?: string,
  ): Promise<Product[]> {
    const to = Math.max(0, limit - 1);
    const order = sortParam(sort);
    const url = `${this.config.baseUrl}/api/catalog_system/pub/products/search/${encodeURIComponent(query)}?_from=0&_to=${to}${order}`;
    return this.readProducts(url, segment, sellerId);
  }

  private async searchFilter(filter: string, segment: Segment | null, sellerId?: string): Promise<Product[]> {
    const url = `${this.config.baseUrl}/api/catalog_system/pub/products/search?fq=${encodeURIComponent(filter)}&_from=0&_to=4`;
    return this.readProducts(url, segment, sellerId);
  }

  private async readProducts(url: string, segment: Segment | null, sellerId?: string): Promise<Product[]> {
    const headers = segmentHeaders(segment);
    const data = await httpClient().json<unknown>(url, { headers });
    if (!Array.isArray(data)) return [];
    return data
      .map((row) => mapVtexProduct(row as Record<string, unknown>, this.id, sellerId))
      .filter((product): product is Product => product != null);
  }

  private async segment(postalCode: string): Promise<Segment | null> {
    const key = `${this.id}:${postalCode}`;
    const cached = segments.get(key);
    if (cached && cached.expires > Date.now()) return cached.value;
    try {
      const response = await httpClient().json<{ segmentToken?: string }>(`${this.config.baseUrl}/api/sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          public: {
            country: { value: "ARG" },
            postalCode: { value: postalCode },
          },
        }),
        cacheable: false,
      });
      const token = response.segmentToken;
      const value = token ? { token, ...decodeSegment(token) } : null;
      segments.set(key, { expires: Date.now() + 30 * 60 * 1000, value });
      return value;
    } catch {
      segments.set(key, { expires: Date.now() + 60 * 1000, value: null });
      return null;
    }
  }

  private async getOrderForm(orderFormId: string, headers: Record<string, string>): Promise<Record<string, unknown> | null> {
    try {
      return await httpClient().json<Record<string, unknown>>(
        `${this.config.baseUrl}/api/checkout/pub/orderForm/${orderFormId}`,
        { headers, cacheable: false },
      );
    } catch {
      return null;
    }
  }

  private async syncItems(
    orderFormId: string,
    orderForm: Record<string, unknown>,
    cart: Cart,
    headers: Record<string, string>,
  ): Promise<Record<string, unknown>> {
    let current = orderForm;
    const remote = Array.isArray(current.items) ? (current.items as Record<string, unknown>[]) : [];
    const wanted = new Map(cart.items.map((item) => [item.skuId, item]));
    const updates: Array<{ index: number; quantity: number }> = [];
    remote.forEach((item, index) => {
      const sku = String(item.id || "");
      const desired = wanted.get(sku);
      const quantity = desired ? desired.quantity : 0;
      if (Number(item.quantity) !== quantity) updates.push({ index, quantity });
      if (desired) wanted.delete(sku);
    });
    if (updates.length) {
      current = await httpClient().json<Record<string, unknown>>(
        `${this.config.baseUrl}/api/checkout/pub/orderForm/${orderFormId}/items/update`,
        {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({ orderItems: updates }),
          cacheable: false,
        },
      );
    }
    const additions = [...wanted.values()];
    if (additions.length) {
      current = await httpClient().json<Record<string, unknown>>(
        `${this.config.baseUrl}/api/checkout/pub/orderForm/${orderFormId}/items`,
        {
          method: "POST",
          headers: { ...headers, "Content-Type": "application/json" },
          body: JSON.stringify({
            orderItems: additions.map((item) => ({
              id: item.skuId,
              quantity: item.quantity,
              seller: item.sellerId || "1",
            })),
          }),
          cacheable: false,
        },
      );
    }
    return current;
  }
}

function segmentHeaders(segment: Segment | null): Record<string, string> {
  if (!segment) return {};
  return { Cookie: `vtex_segment=${segment.token}` };
}

function clampLimit(limit: number | undefined): number {
  if (!limit || !Number.isFinite(limit)) return 8;
  return Math.max(1, Math.min(24, Math.trunc(limit)));
}

function sortParam(sort: SortOrder | undefined): string {
  if (sort === "price_asc") return "&O=OrderByPriceASC";
  if (sort === "price_desc") return "&O=OrderByPriceDESC";
  return "";
}

export function createVtexStore(config: VtexConfig): StoreAdapter {
  return new VtexStore(config);
}
