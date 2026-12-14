import {
  coverageTableEnabled,
  decideCoverage,
  emptyShelfWarning,
  gapFor,
  loadCoverageFile,
  usableShelf,
} from "../core/coverage.js";
import { StoreRequestError, httpClient } from "../core/http.js";
import { withQueryWordFallback } from "../core/query-words.js";
import { fromCents, normalizePostal, parseMoney, priceSpan, publishPrice, round2 } from "../core/money.js";
import { nameSizeFields } from "../core/name-size.js";
import { promosFromVtexProduct } from "../core/promos.js";
import type {
  Cart,
  LocationOption,
  PriceSource,
  Product,
  RemoteQuote,
  SearchResult,
  SiteRaw,
  SiteUnitPrice,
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
const RAW_KEY = /gramaje|unidad|precio|contenido|medida|formato/i;

export function clearVtexSegmentCache(): void {
  segments.clear();
}

function firstString(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    const first = value[0];
    if (first != null && typeof first !== "object") return String(first);
    return undefined;
  }
  if (value != null && typeof value !== "object") return String(value);
  return undefined;
}

function positive(value: unknown): number | undefined {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed) || !(parsed > 0)) return undefined;
  return round2(parsed);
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

function offerOf(seller: Record<string, unknown>): Record<string, unknown> {
  return (seller.commertialOffer || {}) as Record<string, unknown>;
}

function sellerInStock(seller: Record<string, unknown>): boolean {
  const offer = offerOf(seller);
  const qty = Number(offer.AvailableQuantity);
  return offer.IsAvailable !== false && Number.isFinite(qty) && qty > 0;
}

function pickItem(items: Record<string, unknown>[], matchId?: string): Record<string, unknown> | undefined {
  const matched = matchId
    ? items.filter((item) => String(item.itemId || "") === matchId || String(item.ean || "") === matchId)
    : [];
  const pool = matched.length ? matched : items;
  return pool.find((item) => ((item.sellers as Record<string, unknown>[]) || []).some(sellerInStock)) || pool[0];
}

function rangeSide(raw: Record<string, unknown>, key: "sellingPrice" | "listPrice"): { low?: number; high?: number } {
  const range = raw.priceRange;
  if (!range || typeof range !== "object") return {};
  const side = (range as Record<string, unknown>)[key];
  if (!side || typeof side !== "object") return {};
  const low = Number((side as Record<string, unknown>).lowPrice);
  const high = Number((side as Record<string, unknown>).highPrice);
  return {
    ...(Number.isFinite(low) && low > 0 ? { low } : {}),
    ...(Number.isFinite(high) && high > 0 ? { high } : {}),
  };
}

/** Jumbo, Disco y Vea. En esas tres, ListPrice y priceRange.listPrice están en centavos. */
const LIST_PRICE_IN_CENTS = new Set(["jumbo", "disco", "vea"]);

/**
 * Precio de góndola, en pesos en todas las cadenas: priceRange.sellingPrice.lowPrice
 * si viene, y si no commertialOffer.Price. No se divide.
 *
 * Precio de lista:
 * - Jumbo, Disco y Vea: priceRange.listPrice y commertialOffer.ListPrice están en centavos
 *   (303000 en el payload es $3030 en el sitio) y no se publican. El de la góndola es
 *   commertialOffer.PriceWithoutDiscount cuando ya está en pesos y no queda debajo del
 *   precio. Si falta, ListPrice se divide por 100 (escala fija de ese campo). Si ese
 *   resultado también queda debajo, el sitio no muestra una lista menor y se publica
 *   el precio de góndola.
 * - Las demás cadenas: priceRange.listPrice.lowPrice, o si no ListPrice, ya en pesos.
 *
 * unit/scale normalization of a single field so it matches what the site displays is allowed;
 * cross-field or cross-chain inference is not.
 */
export function readVtexShelf(
  raw: Record<string, unknown>,
  offer: Record<string, unknown>,
  storeId: string,
): { price: number | null; listPrice: number | null; priceSource: PriceSource } {
  const sell = rangeSide(raw, "sellingPrice");
  const listSide = rangeSide(raw, "listPrice");
  const offerPrice = positive(offer.Price);
  const offerListPrice = positive(offer.ListPrice);
  const withoutDiscount = positive(offer.PriceWithoutDiscount);
  const fromRange = sell.low != null;
  const selling = fromRange ? positive(sell.low) : offerPrice;
  const cencosud = LIST_PRICE_IN_CENTS.has(storeId);
  const list = cencosud
    ? cencosudListPesos(selling, listSide.low, offerListPrice, withoutDiscount)
    : listSide.low != null
      ? positive(listSide.low)
      : offerListPrice;
  const priceSource: PriceSource = {
    source: fromRange ? "priceRange" : "commercialOffer",
    ...(selling != null ? { sellingPrice: selling } : {}),
    ...(list != null ? { listPrice: list } : {}),
    ...(offerPrice != null ? { offerPrice } : {}),
    ...(offerListPrice != null ? { offerListPrice } : {}),
    ...(cencosud && withoutDiscount != null ? { priceWithoutDiscount: withoutDiscount } : {}),
    ...(sell.high != null ? { highSellingPrice: round2(sell.high) } : {}),
    ...(!cencosud && listSide.high != null ? { highListPrice: round2(listSide.high) } : {}),
  };
  return { price: publishPrice(selling ?? 0), listPrice: publishPrice(list ?? 0), priceSource };
}

/**
 * Lista que muestra Jumbo, Disco o Vea, en pesos.
 * PriceWithoutDiscount es el campo de la góndola, salvo que venga en centavos
 * (más de 10 veces el precio) o por debajo del precio que estamos publicando.
 * El respaldo es ListPrice / 100, la escala fija de ese campo. Si también queda
 * debajo, la góndola no muestra una lista menor y el listPrice es el precio.
 */
function cencosudListPesos(
  selling: number | undefined,
  rangeList: number | undefined,
  offerList: number | undefined,
  withoutDiscount: number | undefined,
): number | undefined {
  if (withoutDiscount != null && samePesoScale(withoutDiscount, selling)) return withoutDiscount;
  const cents = rangeList ?? offerList;
  const fromCents = cents == null ? undefined : round2(cents / 100);
  if (fromCents != null && samePesoScale(fromCents, selling)) return fromCents;
  return selling ?? withoutDiscount ?? fromCents;
}

function samePesoScale(value: number, selling: number | undefined): boolean {
  if (selling == null || !(selling > 0)) return true;
  return value + 0.009 >= selling && value <= selling * 10;
}

function collectRaw(raw: Record<string, unknown>, item: Record<string, unknown>): SiteRaw {
  const specs: Record<string, string> = {};
  const gramaje: Record<string, string> = {};
  const take = (key: string, value: unknown) => {
    if (!RAW_KEY.test(key)) return;
    const text = firstString(value);
    if (!text) return;
    if (/gramaje/i.test(key)) gramaje[key] = text;
    else specs[key] = text;
  };
  for (const [key, value] of Object.entries(raw)) take(key, value);
  if (Array.isArray(raw.properties)) {
    for (const entry of raw.properties) {
      const row = entry as { name?: unknown; values?: unknown };
      if (row?.name) take(String(row.name), row.values);
    }
  }
  const measurementUnit = item.measurementUnit != null ? String(item.measurementUnit) : undefined;
  const multiplier = Number(item.unitMultiplier);
  const precioPorUnd = specs.PrecioPorUnd;
  const site: SiteRaw = {};
  if (Object.keys(gramaje).length) site.gramaje = gramaje;
  if (measurementUnit) site.measurementUnit = measurementUnit;
  if (Number.isFinite(multiplier)) site.unitMultiplier = multiplier;
  if (precioPorUnd) site.precioPorUnd = precioPorUnd;
  if (Object.keys(specs).length) site.specs = specs;
  return site;
}

function siteUnitPrice(raw: SiteRaw): SiteUnitPrice | undefined {
  const fromField = raw.precioPorUnd ? parseMoney(raw.precioPorUnd) : undefined;
  const unitText =
    raw.specs?.UnidaddeMedida ||
    raw.gramaje?.["Gramaje de unidad de medida"] ||
    raw.measurementUnit ||
    "";
  if (fromField != null && fromField > 0) {
    return { amount: fromField, unit: unitText, source: "site" };
  }
  const texts = [...Object.values(raw.specs || {}), ...Object.values(raw.gramaje || {})];
  for (const text of texts) {
    const match = text.match(/\$?\s*(\d[\d.,]*)\s*\/\s*(kg|kilos?|l|lt|litros?)\b/i);
    if (!match) continue;
    const amount = parseMoney(match[1]);
    if (amount == null || !(amount > 0)) continue;
    return { amount, unit: match[2], source: "site" };
  }
  return undefined;
}

export function mapVtexProduct(
  raw: Record<string, unknown>,
  storeId: string,
  preferredSeller?: string,
  matchId?: string,
): Product | null {
  const items = Array.isArray(raw.items) ? (raw.items as Record<string, unknown>[]) : [];
  const item = pickItem(items, matchId);
  if (!item) return null;
  const sellers = Array.isArray(item.sellers) ? (item.sellers as Record<string, unknown>[]) : [];
  const seller =
    sellers.find((entry) => preferredSeller && String(entry.sellerId) === preferredSeller && sellerInStock(entry)) ||
    sellers.find((entry) => sellerInStock(entry)) ||
    sellers[0];
  if (!seller) return null;
  const offer = offerOf(seller);
  const prices = readVtexShelf(raw, offer, storeId);
  const stockRaw = Number(offer.AvailableQuantity);
  const stockKnown = Number.isFinite(stockRaw) && stockRaw >= 0;
  const stockReliable = stockKnown && stockRaw < 9999;
  const available = offer.IsAvailable !== false && stockKnown && stockRaw > 0;
  const images = Array.isArray(item.images) ? (item.images as Record<string, unknown>[]) : [];
  const ean = item.ean ? String(item.ean) : undefined;
  const name = String(raw.productName || item.nameComplete || item.name || "");
  const site = collectRaw(raw, item);
  const unitPrice = siteUnitPrice(site);
  const sized = nameSizeFields(name, prices.price);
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
    priceSource: prices.priceSource,
    ...(Object.keys(site).length ? { raw: site } : {}),
    ...sized,
    ...(unitPrice ? { unitPrice } : {}),
    available,
    ...(stockKnown ? { stock: stockRaw } : {}),
    stockReliable,
    sellerId: seller.sellerId ? String(seller.sellerId) : undefined,
    sellerName: seller.sellerName ? String(seller.sellerName) : undefined,
    promos: promosFromVtexProduct(offer, raw.clusterHighlights, prices.price ?? undefined),
  };
}

/**
 * intelligent-search responde [] cuando la palabra es una categoría
 * ("chocolate", "pollo"). En ese caso el mismo sitio responde por catalog_system.
 */
export function intelligentSearchFound(products: Product[] | null): boolean {
  return (products?.length ?? 0) > 0;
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
    const found = await this.searchCovered(query, ctx);
    return withQueryWordFallback(query, found, (next) => this.searchCovered(next, ctx));
  }

  private async searchCovered(query: string, ctx: StoreContext): Promise<SearchResult> {
    const requested = normalizePostal(ctx.postalCode);
    const primary = await this.searchPostal(query, ctx, requested);
    const gaps = loadCoverageFile().gaps;
    const tableEnabled = coverageTableEnabled();
    const decision = decideCoverage({
      chain: this.id,
      postalCode: requested,
      usable: usableShelf(primary.products),
      override: ctx.fallbackPostalCodes,
      tableEnabled,
      gaps,
    });
    if (decision) {
      for (const postalCode of decision.fallbacks) {
        const next = await this.searchPostal(query, ctx, postalCode);
        if (!usableShelf(next.products)) continue;
        const reason = `${decision.reason} Precios publicados con el CP ${postalCode}.`;
        return {
          ...next,
          postalCodeRequested: requested,
          locationWarning: reason,
          coverage: { requestedPostalCode: requested, usedPostalCode: postalCode, reason },
          note: [next.note, reason].filter(Boolean).join(" "),
        };
      }
      const reason = `${decision.reason} Ningún CP de respaldo (${decision.fallbacks.join(", ")}) devolvió un producto disponible con precio.`;
      return { ...primary, postalCodeRequested: requested, locationWarning: reason, note: [primary.note, reason].filter(Boolean).join(" ") };
    }
    const gap = tableEnabled ? gapFor(this.id, requested, gaps) : undefined;
    if (!usableShelf(primary.products)) {
      const reason = gap ? `${gap.reason} No se cambió el CP ${requested}.` : emptyShelfWarning(requested);
      return { ...primary, locationWarning: reason, note: [primary.note, reason].filter(Boolean).join(" ") };
    }
    if (gap) {
      const reason = `${gap.reason} No se cambió el CP ${requested}.`;
      return { ...primary, locationWarning: reason, note: [primary.note, reason].filter(Boolean).join(" ") };
    }
    return primary;
  }

  private async searchPostal(query: string, ctx: StoreContext, postalCode: string): Promise<SearchResult> {
    const limit = clampLimit(ctx.limit);
    const segment = await this.segment(postalCode);
    const products = await this.searchBoth(query, limit, ctx.sort, segment, ctx.sellerId, true);
    return {
      store: this.id,
      storeName: this.name,
      query,
      products,
      priceRange: priceSpan(products.map((product) => product.price)),
      postalCode,
      note: segment
        ? "Precios con la sesión pública de VTEX para ese código postal. El precio de góndola ya está en pesos. En Jumbo, Disco y Vea el listPrice publicado es PriceWithoutDiscount: el ListPrice del payload está en centavos y no se muestra."
        : "La sesión por código postal no respondió. Los precios son los del canal público, copiados del payload.",
    };
  }

  async getProduct(id: string, ctx: StoreContext): Promise<Product | null> {
    const postalCode = normalizePostal(ctx.postalCode);
    const segment = await this.segment(postalCode);
    const trimmed = id.trim();
    const exact = (product: Product) => product.id === trimmed || product.skuId === trimmed || product.ean === trimmed;
    if (/^\d{8,14}$/.test(trimmed) || /^\d+$/.test(trimmed)) {
      const rows = await this.searchIntelligent(trimmed, 8, "relevance", segment, ctx.sellerId, false);
      const match = rows.find(exact);
      if (match) return match;
    }
    const filters: string[] = [];
    if (/^\d{8,14}$/.test(trimmed)) filters.push(`alternateIds_Ean:${trimmed}`);
    // productId y skuId son Int32. Un EAN de 13 dígitos no entra y VTEX responde 400.
    if (/^\d{1,10}$/.test(trimmed) && Number(trimmed) > 0 && Number(trimmed) <= 2_147_483_647) {
      filters.push(`productId:${trimmed}`);
      filters.push(`skuId:${trimmed}`);
    }
    for (const filter of filters) {
      const rows = await this.searchFilter(filter, segment, ctx.sellerId);
      const match = rows.find(exact);
      if (match) return match;
    }
    const fallback = await this.searchCatalog(trimmed, 8, "relevance", segment, ctx.sellerId);
    return fallback.find(exact) || null;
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
    } catch (error) {
      if (!(error instanceof StoreRequestError)) throw error;
      options.push({
        id: postalCode,
        name: `Código postal ${postalCode}`,
        kind: "postal_code",
        postalCode,
        note: "El sitio no devolvió la ciudad de este CP. La búsqueda igual usa el código.",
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
    } catch (error) {
      if (!(error instanceof StoreRequestError)) throw error;
      // Jumbo, Disco y Vea a veces rechazan /regions. La sesión pública igual mueve el precio.
    }
    return options;
  }

  async quoteCart(cart: Cart): Promise<RemoteQuote> {
    const postalCode = normalizePostal(cart.postalCode);
    const segment = await this.segment(postalCode);
    const headers = segmentHeaders(segment);
    const messages: string[] = [];
    try {
      let orderForm = cart.remote?.orderFormId ? await this.getOrderForm(cart.remote.orderFormId, headers) : null;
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

  private async searchBoth(
    query: string,
    limit: number,
    sort: SortOrder | undefined,
    segment: Segment | null,
    sellerId: string | undefined,
    hideUnavailable: boolean,
  ): Promise<Product[]> {
    let intelligent: Product[] | undefined;
    let intelligentError: unknown;
    try {
      intelligent = await this.searchIntelligent(query, limit, sort, segment, sellerId, hideUnavailable);
      if (intelligentSearchFound(intelligent)) return intelligent;
    } catch (error) {
      intelligentError = error;
    }
    try {
      return await this.searchCatalog(query, limit, sort, segment, sellerId);
    } catch (error) {
      // La búsqueda principal respondió vacía. El catálogo es el otro endpoint del sitio:
      // si también falla, se informa el error. Si la principal ya respondió, se respeta ese vacío.
      if (intelligent) return intelligent;
      throw intelligentError ?? error;
    }
  }

  private async searchCatalog(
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

  private async searchIntelligent(
    query: string,
    limit: number,
    sort: SortOrder | undefined,
    segment: Segment | null,
    sellerId: string | undefined,
    hideUnavailable: boolean,
  ): Promise<Product[]> {
    const url = new URL(`${this.config.baseUrl}/api/io/_v/api/intelligent-search/product_search`);
    url.searchParams.set("query", query);
    url.searchParams.set("page", "1");
    url.searchParams.set("count", String(limit));
    url.searchParams.set("hideUnavailableItems", hideUnavailable ? "true" : "false");
    if (sort === "price_asc") url.searchParams.set("sort", "price:asc");
    if (sort === "price_desc") url.searchParams.set("sort", "price:desc");
    const data = await httpClient().json<unknown>(url.toString(), { headers: segmentHeaders(segment) });
    if (!data || typeof data !== "object" || !Array.isArray((data as { products?: unknown }).products)) {
      throw new StoreRequestError(`Respuesta de búsqueda inesperada de ${this.config.baseUrl}`, 200, url.toString());
    }
    return ((data as { products: Record<string, unknown>[] }).products)
      .map((row) => this.withAbsoluteUrl(mapVtexProduct(row, this.id, sellerId)))
      .filter((product): product is Product => product != null);
  }

  private withAbsoluteUrl(product: Product | null): Product | null {
    if (!product) return null;
    if (product.url.startsWith("/")) product.url = `${this.config.baseUrl}${product.url}`;
    return product;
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
      .map((row) => this.withAbsoluteUrl(mapVtexProduct(row as Record<string, unknown>, this.id, sellerId)))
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
    } catch (error) {
      if (!(error instanceof StoreRequestError)) throw error;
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
    } catch (error) {
      if (!(error instanceof StoreRequestError)) throw error;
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
