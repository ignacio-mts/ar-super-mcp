import { httpClient } from "../core/http.js";
import { applyQueryRelevance, markUnitPriceOutliers, priceUnlessUnrelated, searchWithFallback } from "../core/fallback.js";
import {
  combineUnitPrices,
  fromCents,
  nameSaysApproximate,
  normalizePostal,
  normalizeShelfPrices,
  pesosFromMaybeCents,
  nameSaysPerKilo,
  nameSaysPackage,
  countTimesMass,
  detachedMassCount,
  nameIsLiquid,
  parsePackSize,
  pieceCountBesideSize,
  priceSpan,
  publishPrice,
  round2,
  isPlaceholderMeasure,
  sanePackUnit,
  unitPriceFromFactor,
  unitPriceFromGramaje,
  unitPriceFromPack,
  unitPricePerKilo,
} from "../core/money.js";
import { resolveSpecs, specSheetFromVtex, unitFromSpecs } from "../core/specs.js";
import { bestEffectivePrice, promosFromVtexProduct, withImplicitPromo } from "../core/promos.js";
import type {
  Cart,
  LocationOption,
  PriceRange,
  PriceSource,
  Product,
  RemoteQuote,
  SearchResult,
  SortOrder,
  StoreAdapter,
  StoreContext,
  UnitPrice,
} from "../core/types.js";

/**
 * "80 g 3 u" en el nombre es 80 g. Si el gramaje es ~3 veces eso, la ficha confirma
 * que 80 g es cada unidad y el total es el gramaje. Si el gramaje coincide con el
 * tamaño del nombre (210 g 4 u con factor 0,21, o 240 g 3 u con factor 0,24), no se multiplica.
 */
function corroboratePieceCount(
  name: string,
  fromName: UnitPrice | undefined,
  fromGramaje: UnitPrice | undefined,
): UnitPrice | undefined {
  const pieces = pieceCountBesideSize(name);
  if (!pieces || !fromName || !fromGramaje) return undefined;
  if (fromName.unit !== "kg" && fromName.unit !== "l") return undefined;
  if (fromGramaje.unit !== fromName.unit) return undefined;
  if (fromName.amount <= 0) return undefined;
  const ratio = fromGramaje.amount / fromName.amount;
  if (!(ratio > 1.2) || Math.abs(ratio - pieces) / pieces > 0.08) return undefined;
  return {
    ...fromGramaje,
    confidence: "verified",
    specSource: fromGramaje.specSource || "vtex:gramaje",
  };
}

/**
 * "4u 95g" o "x5 108 g": el gramaje igual a N × el peso es el paquete.
 * Si el gramaje repite el peso chico, ese peso ya es el total y no se multiplica.
 */
function corroborateCountTimesMass(
  name: string,
  fromName: UnitPrice | undefined,
  fromGramaje: UnitPrice | undefined,
): UnitPrice | undefined {
  const counted = countTimesMass(name);
  if (!counted || !fromName || !fromGramaje) return undefined;
  if (fromName.unit !== "kg" || fromGramaje.unit !== "kg") return undefined;
  if (Math.abs(fromName.amount - counted.each) / counted.each > 0.08) return undefined;
  const total = counted.count * counted.each;
  if (!(total > 0) || Math.abs(fromGramaje.amount - total) / total > 0.08) return undefined;
  return { ...fromGramaje, confidence: "verified", specSource: fromGramaje.specSource || "vtex:gramaje" };
}

/**
 * "Pack X3 … 324 g": el gramaje o PrecioPorUnd igual a 3 × 324 g confirma el total.
 * Sin eso, el peso del nombre queda como el paquete.
 */
function corroborateDetachedPack(
  raw: Record<string, unknown>,
  name: string,
  price: number,
  fromGramaje: UnitPrice | undefined,
): UnitPrice | undefined {
  const times = detachedMassCount(name);
  const named = parsePackSize(name);
  if (!times || !named || named.unit !== "kg" || !(price > 0)) return undefined;
  const total = named.amount * times;
  if (!(total > 0)) return undefined;
  if (fromGramaje?.unit === "kg" && Math.abs(fromGramaje.amount - total) / total <= 0.08) {
    return { ...fromGramaje, confidence: "verified", specSource: fromGramaje.specSource || "vtex:gramaje" };
  }
  const perRaw = specString(raw, "PrecioPorUnd");
  if (!perRaw) return undefined;
  const perUnit = sheetMoney(perRaw);
  if (!perUnit) return undefined;
  if (Math.abs(price / perUnit - total) / total > 0.08) return undefined;
  const unit = unitPriceFromFactor(total, "kg", price);
  if (!unit) return undefined;
  return { ...unit, confidence: "verified", specSource: "vtex:PrecioPorUnd" };
}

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

export function clearVtexSegmentCache(): void {
  segments.clear();
}

function specString(product: Record<string, unknown>, key: string): string | undefined {
  const value = product[key];
  if (Array.isArray(value)) {
    const first = value[0];
    if (first != null && typeof first !== "object") return String(first);
  } else if (value != null && typeof value !== "object") {
    return String(value);
  }
  const props = product.properties;
  if (!Array.isArray(props)) return undefined;
  const hit = props.find((entry) => {
    const row = entry as { name?: unknown };
    return String(row?.name || "").toLowerCase() === key.toLowerCase();
  }) as { values?: unknown } | undefined;
  const values = hit?.values;
  if (Array.isArray(values) && values[0] != null) return String(values[0]);
  return undefined;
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
  const prices = resolveShelfPrices(raw, offer);
  const stockRaw = Number(offer.AvailableQuantity);
  const stockKnown = Number.isFinite(stockRaw) && stockRaw >= 0;
  const stockReliable = stockKnown && stockRaw < 9999;
  const available = offer.IsAvailable === false || !stockKnown || stockRaw === 0 ? false : prices.price > 0;
  const images = Array.isArray(item.images) ? (item.images as Record<string, unknown>[]) : [];
  const ean = item.ean ? String(item.ean) : undefined;
  const name = String(raw.productName || item.nameComplete || item.name || "");
  const brand = raw.brand ? String(raw.brand) : undefined;
  const specSheet = specSheetFromVtex(raw);
  const specs = resolveSpecs({ store: storeId, name, brand, ean, sheet: specSheet });
  const shelf = publishPrice(prices.price);
  const household = /rollo|papel higien|gaseosa|detergente/.test(name.toLowerCase());
  const published = available ? shelf : null;
  const weighed = published != null ? shelfPerKilogram(item, raw, name, published) : {};
  const fromSpecs = published != null ? unitFromSpecs(specs, published) : undefined;
  const fromName = published != null ? unitPriceFromPack(name, published) : undefined;
  const fromGramaje =
    published != null
      ? unitPriceFromGramaje(
          {
            factor: specString(raw, "Gramaje factor de conversión"),
            consumo: specString(raw, "Gramaje de unidad de consumo"),
            unit: specString(raw, "Gramaje de unidad de medida"),
          },
          published,
        )
      : undefined;
  const fromMeasure = published != null ? unitPriceFromMeasurement(item, published) : undefined;
  const measuredContent = catalogContent(item, fromMeasure);
  const fromReference = published != null ? unitFromReferencePrice(raw, name, published) : undefined;
  const corroborated =
    corroboratePieceCount(name, fromName ?? fromSpecs, fromGramaje) ||
    corroborateCountTimesMass(name, fromName ?? fromSpecs, fromGramaje) ||
    (published != null ? corroborateDetachedPack(raw, name, published, fromGramaje) : undefined);
  const sheetBacked = published != null ? unitFromCorroboratedSheet(raw, name, published, fromGramaje) : undefined;
  const innerCase = published != null ? unitFromInnerCase(raw, name, published) : undefined;
  let picked =
    corroborated ||
    innerCase ||
    sheetBacked ||
    weighed.unit ||
    (measuredContent && fromName && measuredContent.unit !== fromName.unit ? measuredContent : undefined) ||
    fromReference ||
    fromSpecs ||
    fromName ||
    fromMeasure ||
    (published != null ? combineUnitPrices(fromName, fromGramaje, published) : undefined);
  if (picked && isPlaceholderMeasure(picked.amount, picked.unit, name) && !weighed.unit && !measuredContent) {
    picked = fromName;
  }
  const sane = sanePackUnit({ name, price: published ?? 0, unit: picked });
  const unit = published != null ? sane.unit : undefined;
  if (unit?.specSource === "vtex:PrecioPorUnd") {
    const fact = { value: unit.amount, confidence: unit.confidence || "verified", specSource: unit.specSource };
    if (unit.unit === "kg") {
      specs.kilograms = fact;
      delete specs.liters;
    } else if (unit.unit === "l") {
      specs.liters = fact;
      delete specs.kilograms;
    }
  } else if (unit?.unit === "kg" && (unit.specSource === "vtex:measurementUnit" || unit.specSource === "nombre:aprox" || unit.specSource === "vtex:unitMultiplier")) {
    specs.kilograms = { value: unit.amount, confidence: unit.confidence || "inferred", specSource: unit.specSource };
  } else if (!unit && picked?.unit === "kg") {
    delete specs.kilograms;
  }
  const categories = Array.isArray(raw.categories)
    ? raw.categories.filter((entry): entry is string => typeof entry === "string")
    : undefined;
  const promos = withImplicitPromo(
    promosFromVtexProduct(offer, raw.clusterHighlights, prices.price),
    prices.price,
    prices.listPrice,
  );
  const alerts: string[] = [];
  if (weighed.alert) alerts.push(weighed.alert);
  if (published != null && sane.alert) alerts.push(sane.alert);
  if (!available) alerts.push("Sin stock");
  if (!available && prices.price > 0 && prices.price < 100 && household) {
    alerts.push(`El catálogo sin stock trae $${prices.price}, un precio que no cierra para este producto. No se publica.`);
  }
  if (published != null && !unit && !parsePackSize(name) && !weighed.unit) {
    const medida = specString(raw, "UnidaddeMedida");
    if (medida && isPlaceholderMeasure(1, "kg", name) && /1\s*k/i.test(medida)) {
      alerts.push("La ficha dice 1 kg pero el nombre no trae un tamaño. No se compara por kilo.");
    }
  }
  return {
    store: storeId,
    id: String(raw.productId || ""),
    skuId: String(item.itemId || ""),
    name,
    brand,
    ean: ean && ean !== "null" ? ean : undefined,
    url: String(raw.link || ""),
    imageUrl: images[0]?.imageUrl ? String(images[0].imageUrl) : undefined,
    price: published,
    listPrice: published == null ? null : prices.listPrice,
    currency: "ARS",
    priceSource: prices.priceSource,
    priceRange: prices.priceRange,
    specs,
    specSheet,
    ...(categories?.length ? { categories } : {}),
    available,
    ...(stockReliable ? { stock: stockRaw } : {}),
    stockReliable,
    priceReliable: available && prices.price > 0,
    sellerId: seller.sellerId ? String(seller.sellerId) : undefined,
    sellerName: seller.sellerName ? String(seller.sellerName) : undefined,
    unit,
    promos,
    ...(published != null ? { bestEffectivePrice: bestEffectivePrice(published, promos) } : {}),
    ...(alerts.length ? { alerts } : {}),
  };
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

/**
 * intelligent-search publica el precio de góndola en priceRange.
 * commertialOffer.Price a veces queda viejo (Jumbo Mañanita: 2899 contra 6100 de góndola).
 * listPrice a veces llega en centavos (Vea Fresh 214050).
 */
function resolveShelfPrices(
  raw: Record<string, unknown>,
  offer: Record<string, unknown>,
): { price: number; listPrice: number; priceSource: PriceSource; priceRange: PriceRange } {
  const sell = rangeSide(raw, "sellingPrice");
  const listSide = rangeSide(raw, "listPrice");
  const offerPrice = Number(offer.Price);
  const offerListPrice = Number(offer.ListPrice);
  const sellingRaw = sell.low ?? (Number.isFinite(offerPrice) && offerPrice > 0 ? offerPrice : 0);
  const listRaw = listSide.low ?? (Number.isFinite(offerListPrice) && offerListPrice > 0 ? offerListPrice : sellingRaw);
  const normalized = normalizeShelfPrices(sellingRaw, listRaw);
  const selling = normalized.price;
  const listInPesos = normalized.listPrice;
  const offerInPesos = Number.isFinite(offerPrice) && offerPrice > 0 ? round2(offerPrice) : undefined;
  const offerListAnchor = offerInPesos && offerInPesos > 0 ? offerInPesos : selling;
  const offerListInPesos =
    Number.isFinite(offerListPrice) && offerListPrice > 0
      ? normalizeShelfPrices(offerListAnchor, offerListPrice).listPrice
      : undefined;
  const highSell = sell.high != null ? pesosFromMaybeCents(sell.high, selling || sellingRaw) : selling;
  const highList = listSide.high != null ? normalizeShelfPrices(selling || sellingRaw, listSide.high).listPrice : listInPesos;
  return {
    ...normalized,
    priceSource: {
      source: sell.low != null ? "priceRange" : "commercialOffer",
      ...(selling > 0 ? { sellingPrice: selling } : {}),
      ...(listInPesos > 0 ? { listPrice: listInPesos } : {}),
      ...(offerInPesos != null ? { offerPrice: offerInPesos } : {}),
      ...(offerListInPesos != null ? { offerListPrice: offerListInPesos } : {}),
    },
    priceRange: {
      sellingPrice: { lowPrice: selling, highPrice: round2(highSell || selling) },
      listPrice: { lowPrice: round2(listInPesos || selling), highPrice: round2(highList || listInPesos || selling) },
    },
  };
}

/** El catálogo viejo todavía publica el SKU, pero la búsqueda de la tienda no lo ofrece en este CP. */
export function unlistedCatalogProduct(product: Product): Product {
  const alerts = [...(product.alerts ?? [])];
  const note = "No está en la búsqueda de la tienda para este CP. El precio del catálogo viejo no se usa para comparar.";
  if (!alerts.some((alert) => /sin stock/i.test(alert))) alerts.unshift("Sin stock");
  if (!alerts.includes(note)) alerts.push(note);
  return {
    ...product,
    available: false,
    price: null,
    listPrice: null,
    stock: 0,
    stockReliable: true,
    priceReliable: false,
    alerts,
  };
}

function namedKilograms(name: string): number | undefined {
  if (nameSaysPerKilo(name) || nameSaysApproximate(name)) return undefined;
  const parsed = parsePackSize(name);
  return parsed?.unit === "kg" ? parsed.amount : undefined;
}

function massLabel(kg: number): string {
  if (kg >= 1) return `${String(round2(kg)).replace(".", ",")} kg`;
  const grams = round2(kg * 1000);
  return `${String(grams).replace(".", ",")} g`;
}

/** La ficha dice que el precio ya está expresado por 1 kg (no por la pieza). */
function gramajePricesPerKilo(raw: Record<string, unknown>): boolean {
  const factorRaw = specString(raw, "Gramaje factor de conversión");
  if (!factorRaw) return false;
  const factor = Number(factorRaw.replace(",", "."));
  if (!Number.isFinite(factor) || Math.abs(factor - 1) > 0.05) return false;
  const text = `${specString(raw, "Gramaje de unidad de medida") || ""} ${specString(raw, "Gramaje descripción de medida") || ""}`.toLowerCase();
  return /a\s*1\s*k(?:g|ilo)|por\s*k(?:g|ilo)/.test(text);
}

/**
 * La ficha (UnidaddeMedida o gramaje) no coincide con el peso del nombre.
 * PrecioPorUnd cierra con el tamaño de la ficha: ese tamaño es el paquete.
 * Si el ratio no cierra, no se devuelve nada y queda el nombre.
 */
function unitFromCorroboratedSheet(
  raw: Record<string, unknown>,
  name: string,
  price: number,
  fromGramaje: UnitPrice | undefined,
): UnitPrice | undefined {
  const named = parsePackSize(name);
  if (!named || (named.unit !== "kg" && named.unit !== "l") || !(price > 0)) return undefined;
  const perRaw = specString(raw, "PrecioPorUnd");
  if (!perRaw) return undefined;
  const perUnit = sheetMoney(perRaw);
  if (!perUnit) return undefined;
  const ratio = price / perUnit;
  const sheet = parsePackSize(specString(raw, "UnidaddeMedida") || "");
  const candidates: Array<{ amount: number; unit: "kg" | "l" }> = [];
  if (sheet && (sheet.unit === "kg" || sheet.unit === "l")) candidates.push({ amount: sheet.amount, unit: sheet.unit });
  if (fromGramaje && (fromGramaje.unit === "kg" || fromGramaje.unit === "l")) {
    candidates.push({ amount: fromGramaje.amount, unit: fromGramaje.unit });
  }
  for (const candidate of candidates) {
    // "1 Kg" / "1 LT" es la unidad del PrecioPorUnd, no un paquete de 1. Eso lo resuelve unitFromReferencePrice.
    if (Math.abs(candidate.amount - 1) <= 0.05) continue;
    const agrees =
      candidate.unit === named.unit &&
      Math.abs(candidate.amount - named.amount) / Math.max(named.amount, 0.001) <= 0.08;
    if (agrees) continue;
    // "500 ml" de aceite no pasa a 0,5 kg porque el número coincida. El polvo sí puede.
    if (named.unit === "l" && candidate.unit === "kg" && nameIsLiquid(name)) continue;
    if (!(candidate.amount > 0) || Math.abs(ratio - candidate.amount) / candidate.amount > 0.08) continue;
    const unit = unitPriceFromFactor(candidate.amount, candidate.unit, price);
    if (!unit) continue;
    return { ...unit, confidence: "verified", specSource: "vtex:PrecioPorUnd" };
  }
  return undefined;
}

/**
 * "20 x 500 Gr" con PrecioPorUnd que cierra con 500 g es el paquete, no el bulto de 20.
 * Si el ratio cierra con el total multiplicado, se deja ese total.
 */
function unitFromInnerCase(raw: Record<string, unknown>, name: string, price: number): UnitPrice | undefined {
  const counted = countTimesMass(name);
  if (!counted || !(price > 0)) return undefined;
  const perRaw = specString(raw, "PrecioPorUnd");
  if (!perRaw) return undefined;
  const perUnit = sheetMoney(perRaw);
  if (!perUnit) return undefined;
  const ratio = price / perUnit;
  const total = counted.count * counted.each;
  if (!(counted.each > 0) || Math.abs(ratio - counted.each) / counted.each > 0.08) return undefined;
  if (Math.abs(ratio - total) / total <= 0.08) return undefined;
  const unit = unitPriceFromFactor(counted.each, "kg", price);
  if (!unit) return undefined;
  return { ...unit, confidence: "verified", specSource: "vtex:PrecioPorUnd" };
}

/**
 * "UnidaddeMedida: 1 Kg" en Día es la unidad del precio de referencia.
 * Si PrecioPorUnd coincide con el precio de góndola, ese precio ya es por kilo.
 * Si el nombre trae un peso (85 g, 150 g), la ficha es la leyenda por kilo y no pisa el paquete.
 */
function sheetMoney(raw: string): number | undefined {
  const text = raw.trim();
  if (!text) return undefined;
  if (/,\d{1,2}$/.test(text)) {
    const value = Number(text.replace(/\./g, "").replace(",", "."));
    return Number.isFinite(value) && value > 0 ? value : undefined;
  }
  const plain = Number(text.replace(/,/g, ""));
  return Number.isFinite(plain) && plain > 0 ? plain : undefined;
}

/**
 * "UnidaddeMedida: 1 Kg" junto con PrecioPorUnd es el precio de 1 kg, no un campo "peso".
 * Si la góndola / ese precio da el mismo número que el nombre (800 ml → 0,8) pero en
 * otra dimensión, manda la unidad de la ficha: el polvo de 800 ml a $5.225/kg es 0,8 kg.
 * Si el número no cierra, o no hay PrecioPorUnd, no se inventa el kilo.
 */
function unitFromReferencePrice(raw: Record<string, unknown>, name: string, price: number): UnitPrice | undefined {
  const medida = specString(raw, "UnidaddeMedida");
  const perRaw = specString(raw, "PrecioPorUnd");
  if (!medida || !perRaw || !(price > 0)) return undefined;
  const sheet = parsePackSize(medida);
  if (!sheet || (sheet.unit !== "kg" && sheet.unit !== "l") || Math.abs(sheet.amount - 1) > 0.05) return undefined;
  const perUnit = sheetMoney(perRaw);
  if (!perUnit) return undefined;
  const ratio = price / perUnit;
  if (!(ratio > 0.05 && ratio < 20)) return undefined;
  const named = parsePackSize(name);
  if (!named || !(named.amount > 0)) return undefined;
  if (Math.abs(named.amount - ratio) / named.amount > 0.08) return undefined;
  if (named.unit === sheet.unit) return undefined;
  if (named.unit === "l" && sheet.unit === "kg" && nameIsLiquid(name)) return undefined;
  const unit = unitPriceFromFactor(ratio, sheet.unit, price);
  if (!unit) return undefined;
  return { ...unit, confidence: "verified", specSource: "vtex:PrecioPorUnd" };
}

function sheetPriceIsPerKilo(raw: Record<string, unknown>, price: number, named: number | undefined): boolean {
  if (named != null) return false;
  const medida = specString(raw, "UnidaddeMedida");
  if (!medida) return false;
  const parsed = parsePackSize(medida);
  if (!(parsed?.unit === "kg" && Math.abs(parsed.amount - 1) < 0.05)) return false;
  const perUnit = specString(raw, "PrecioPorUnd");
  if (!perUnit || !(price > 0)) return true;
  const value = Number(perUnit.replace(/\./g, "").replace(",", "."));
  if (!Number.isFinite(value)) return true;
  const plain = Number(perUnit.replace(",", "."));
  const candidate = Math.abs(plain - price) <= Math.abs(value - price) ? plain : value;
  return Math.abs(candidate - price) / price <= 0.08;
}

/**
 * measurementUnit kg no siempre es el peso que se paga.
 * Un paso menor a 1 (jamón 0,2, queso 0,1) o un "x kg" es el precio por kilo.
 * Un multiplicador de 2 o 3 sin ese peso en el nombre es el peso estimado de la pieza:
 * el precio publicado sigue siendo por kilo. Si el nombre declara ese mismo peso
 * (queso 2 kg) y la ficha no dice "a 1 kg", el precio es del paquete.
 * Si el nombre trae el paso (tomate 500 g y unitMultiplier 0,5) y la cadena igual
 * lo vende por kilo, se publica por kilo y se avisa.
 */
function shelfPerKilogram(
  item: Record<string, unknown>,
  raw: Record<string, unknown>,
  name: string,
  price: number,
): { unit?: UnitPrice; alert?: string } {
  const measurement = String(item.measurementUnit || "").trim().toLowerCase();
  const multiplier = Number(item.unitMultiplier);
  const isKg = measurement === "kg" || measurement === "kgs";
  const selling = [item.sellingUnit, item.priceUnit, raw.sellingUnit, raw.priceUnit]
    .map((value) => (value == null ? "" : String(value)))
    .join(" ")
    .toLowerCase();
  const sellingKg = /\b(kg|kgs|kilo|kilos)\b/.test(selling);
  const named = namedKilograms(name);
  const matchesName =
    named != null && Number.isFinite(multiplier) && multiplier > 0 && Math.abs(named - multiplier) / multiplier <= 0.08;

  if (sellingKg) return { unit: unitPricePerKilo(price, "vtex:measurementUnit") };
  if (nameSaysApproximate(name) && !isKg) return { unit: unitPricePerKilo(price, "nombre:aprox") };
  if (nameSaysPerKilo(name)) return { unit: unitPricePerKilo(price, "nombre:aprox") };
  // "1000 cc" es un litro. Una leyenda "a 1 kg" con factor 1 no pisa ese volumen.
  const namedVolume = parsePackSize(name)?.unit === "l";
  // Un peso explícito distinto de 1 kg (arvejas 300 g) gana a la leyenda genérica "a 1 kg".
  const explicitPack = named != null && Math.abs(named - 1) > 0.05;
  // "UnidaddeMedida: 1 Kg" en un producto que no se vende por kilo no es el paquete.
  if (!namedVolume && !explicitPack && (gramajePricesPerKilo(raw) || (sheetPriceIsPerKilo(raw, price, named) && isKg))) {
    return { unit: unitPricePerKilo(price, "vtex:measurementUnit") };
  }
  if (isKg && Number.isFinite(multiplier) && multiplier > 0 && multiplier < 1) {
    const unit = unitPricePerKilo(price, "vtex:measurementUnit");
    if (matchesName && named != null) {
      return {
        unit,
        alert: `El nombre dice ${massLabel(named)} y la cadena lo marca pesable por kilo. El precio publicado queda por kilo.`,
      };
    }
    return { unit };
  }
  if (isKg && Number.isFinite(multiplier) && multiplier > 1 && named == null) {
    return { unit: unitPricePerKilo(price, "vtex:measurementUnit") };
  }
  // 2,700 kg no es un paquete numerado (eso es el queso de 2 kg). Es el peso estimado
  // de la pieza, el mismo dato que el gramaje "a 1 kg" del pollo fresco.
  const wholeMultiplier = Math.abs(multiplier - Math.round(multiplier)) < 0.001;
  if (isKg && Number.isFinite(multiplier) && multiplier >= 1 && matchesName && !wholeMultiplier) {
    // "Manzana en bolsa 1,5 kg" con unitMultiplier 1,5: el precio es de la bolsa.
    // Sin bolsa ni "x kg", el mismo número es el peso estimado y el precio queda por kilo.
    if (nameSaysPackage(name)) {
      const packed = unitPriceFromFactor(multiplier, "kg", price);
      if (packed) return { unit: { ...packed, confidence: "verified", specSource: "vtex:unitMultiplier" } };
    }
    return {
      unit: unitPricePerKilo(price, "vtex:measurementUnit"),
      alert:
        "El multiplicador coincide con el peso del nombre y no dice si es un paquete o un pesable. El precio publicado queda por kilo.",
    };
  }
  return {};
}

/**
 * g/ml (o un kg distinto de 1) en measurementUnit es el contenido.
 * Sirve cuando el nombre dice "800 ml" y la ficha dice gramos.
 * 1 kg o 1 l sin más datos no pisa al nombre: es la unidad de venta.
 */
function catalogContent(item: Record<string, unknown>, measured: UnitPrice | undefined): UnitPrice | undefined {
  if (!measured) return undefined;
  const unit = String(item.measurementUnit || "").trim().toLowerCase();
  const multiplier = Number(item.unitMultiplier);
  const mass = unit === "kg" || unit === "kgs" || unit === "g" || unit === "gr";
  const volume = unit === "l" || unit === "lt" || unit === "ml";
  if (!mass && !volume) return undefined;
  if (!Number.isFinite(multiplier) || multiplier <= 0) return undefined;
  if ((unit === "kg" || unit === "kgs" || unit === "l" || unit === "lt") && Math.abs(multiplier - 1) < 0.001) return undefined;
  if ((unit === "kg" || unit === "kgs") && multiplier < 1) return undefined;
  return measured;
}

function unitPriceFromMeasurement(item: Record<string, unknown>, price: number) {
  const unit = String(item.measurementUnit || "").toLowerCase();
  const multiplier = Number(item.unitMultiplier ?? 1);
  if (!Number.isFinite(multiplier) || multiplier <= 0) return undefined;
  // En un pesable, unitMultiplier 0,1 es el paso de venta (100 g). El precio de góndola ya es por kilo.
  if (unit === "kg" && multiplier < 1) {
    const perKilo = unitPriceFromFactor(1, "kg", price);
    if (!perKilo) return undefined;
    return { ...perKilo, confidence: "inferred" as const, specSource: "vtex:measurementUnit" };
  }
  if (unit === "kg") return unitPriceFromFactor(multiplier, "kg", price);
  if (unit === "g" || unit === "gr") return unitPriceFromFactor(multiplier, "g", price);
  if (unit === "l" || unit === "lt") return unitPriceFromFactor(multiplier, "l", price);
  if (unit === "ml") return unitPriceFromFactor(multiplier, "ml", price);
  return undefined;
}

/**
 * intelligent-search responde [] y un redirect cuando la palabra es una categoría
 * ("chocolate", "pollo", "lavandina"). Un array vacío no es un resultado: hay que
 * seguir con el fulltext de catalog_system. Vale para cualquier término, no para una lista.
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
    const postalCode = normalizePostal(ctx.postalCode);
    const limit = clampLimit(ctx.limit);
    const segment = await this.segment(postalCode);
    const found = await searchWithFallback(query, limit, (text, count) =>
      this.searchPath(text, count, ctx.sort, segment, ctx.sellerId),
    );
    const products = markUnitPriceOutliers(applyQueryRelevance(query, found.products), query);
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
      postalCode,
      matchedVia: found.matchedVia,
      ...(found.fallbackQuery ? { fallbackQuery: found.fallbackQuery } : {}),
      note:
        (segment
          ? "Precios con la sesión pública de VTEX para ese código postal."
          : "La sesión por código postal no respondió; los precios son los del canal público por defecto.") + via,
    };
  }

  async getProduct(id: string, ctx: StoreContext): Promise<Product | null> {
    const postalCode = normalizePostal(ctx.postalCode);
    const segment = await this.segment(postalCode);
    const trimmed = id.trim();
    const exact = (product: Product) => product.id === trimmed || product.skuId === trimmed || product.ean === trimmed;
    const eanLookup = /^\d{8,14}$/.test(trimmed);
    let storefrontMiss = false;
    if (eanLookup || /^\d+$/.test(trimmed)) {
      const rows = await this.searchIntelligent(trimmed, 8, "relevance", segment, ctx.sellerId, false);
      const match = rows?.find(exact);
      if (match) return match;
      if (rows && eanLookup) storefrontMiss = true;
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
      if (match) return storefrontMiss ? unlistedCatalogProduct(match) : match;
    }
    const fallback = await this.searchPath(trimmed, 8, "relevance", segment, ctx.sellerId, false);
    const found = fallback.find(exact);
    if (!found) return null;
    return storefrontMiss ? unlistedCatalogProduct(found) : found;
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
    hideUnavailable = true,
  ): Promise<Product[]> {
    const intelligent = await this.searchIntelligent(query, limit, sort, segment, sellerId, hideUnavailable);
    if (intelligentSearchFound(intelligent)) return intelligent ?? [];
    const to = Math.max(0, limit - 1);
    const order = sortParam(sort);
    const url = `${this.config.baseUrl}/api/catalog_system/pub/products/search/${encodeURIComponent(query)}?_from=0&_to=${to}${order}`;
    try {
      const catalog = await this.readProducts(url, segment, sellerId);
      if (catalog.length) return catalog;
    } catch {
      // El fulltext del catálogo no respondió. Siguen las variantes de la búsqueda.
    }
    return [];
  }

  private async searchIntelligent(
    query: string,
    limit: number,
    sort: SortOrder | undefined,
    segment: Segment | null,
    sellerId: string | undefined,
    hideUnavailable: boolean,
  ): Promise<Product[] | null> {
    const url = new URL(`${this.config.baseUrl}/api/io/_v/api/intelligent-search/product_search`);
    url.searchParams.set("query", query);
    url.searchParams.set("page", "1");
    url.searchParams.set("count", String(limit));
    url.searchParams.set("hideUnavailableItems", hideUnavailable ? "true" : "false");
    if (sort === "price_asc") url.searchParams.set("sort", "price:asc");
    if (sort === "price_desc") url.searchParams.set("sort", "price:desc");
    try {
      const data = await httpClient().json<unknown>(url.toString(), { headers: segmentHeaders(segment) });
      if (!data || typeof data !== "object" || !Array.isArray((data as { products?: unknown }).products)) return null;
      return ((data as { products: Record<string, unknown>[] }).products)
        .map((row) => this.withAbsoluteUrl(mapVtexProduct(row, this.id, sellerId)))
        .filter((product): product is Product => product != null);
    } catch {
      return null;
    }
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
