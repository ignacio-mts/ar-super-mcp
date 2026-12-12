import { priceSpan, round2 } from "../core/money.js";
import type { Product, SearchResult } from "../core/types.js";
import type { CompareGroup } from "../stores/compare.js";

export interface Violation {
  code: string;
  store?: string;
  name?: string;
  detail: string;
}

const BANNED = ["outlier", "unrelated", "consensus", "relatedness", "specSource", "specs", "specSheet", "bestEffectivePrice", "matchedVia", "fallbackQuery"] as const;

function productViolation(product: Product, code: string, detail: string): Violation {
  return { code, store: product.store, name: product.name, detail };
}

function bannedFields(value: object): string[] {
  return BANNED.filter((key) => key in value && (value as Record<string, unknown>)[key] != null);
}

/**
 * listPrice y price tienen que estar en pesos, en la misma escala.
 * Un listPrice de más de 10 veces el precio sigue en centavos.
 * Un listPrice menor que el precio no es lo que muestra el sitio, salvo que una promo
 * traiga ella misma un precio por encima de su propia lista.
 */
function listScaleViolation(product: Product): Violation | null {
  const price = product.price;
  const list = product.listPrice;
  if (price == null || list == null || !(price > 0) || !(list > 0)) return null;
  if (list > price * 10) {
    return productViolation(product, "list-scale", `listPrice ${list} está a otra escala que price ${price}.`);
  }
  if (list + 0.009 < price && !promoPutsPriceAboveList(product)) {
    return productViolation(
      product,
      "list-below-price",
      `listPrice ${list} es menor que price ${price} y ninguna promo lo explica.`,
    );
  }
  return null;
}

/** En Jumbo, Disco y Vea el listPrice publicado tiene que ser PriceWithoutDiscount cuando ese campo ya está en pesos. */
function displayedListViolation(product: Product): Violation | null {
  const displayed = product.priceSource?.priceWithoutDiscount;
  const price = product.price;
  if (displayed == null || price == null || !(price > 0)) return null;
  if (displayed > price * 10 || displayed + 0.009 < price) return null;
  if (product.listPrice !== round2(displayed)) {
    return productViolation(
      product,
      "list-display",
      `listPrice ${product.listPrice} no es el PriceWithoutDiscount ${displayed} que muestra el sitio.`,
    );
  }
  return null;
}

function promoPutsPriceAboveList(product: Product): boolean {
  return product.promos.some(
    (promo) =>
      promo.affectsPrice !== false &&
      promo.promoPrice != null &&
      promo.regularPrice != null &&
      promo.promoPrice > promo.regularPrice + 0.009,
  );
}

/** El precio publicado tiene que ser el número que leímos del payload. */
export function checkProduct(product: Product): Violation[] {
  const out: Violation[] = [];
  const banned = bannedFields(product);
  if (banned.length) {
    out.push(productViolation(product, "banned-field", `El producto trae ${banned.join(", ")}.`));
  }
  const source = product.priceSource;
  if (source?.source === "commercialOffer") {
    if ((source.offerPrice ?? null) !== product.price) {
      out.push(productViolation(product, "price-mismatch", `price ${product.price} no es offerPrice ${source.offerPrice ?? "null"}.`));
    }
  } else if (source && (source.sellingPrice ?? null) !== product.price) {
    out.push(productViolation(product, "price-mismatch", `price ${product.price} no es sellingPrice ${source.sellingPrice ?? "null"}.`));
  }
  if ((source?.listPrice ?? null) !== product.listPrice) {
    out.push(productViolation(product, "list-mismatch", `listPrice ${product.listPrice} no es el del payload ${source?.listPrice ?? "null"}.`));
  }
  const scale = listScaleViolation(product);
  if (scale) out.push(scale);
  const displayed = displayedListViolation(product);
  if (displayed) out.push(displayed);
  const named = product.sizeFromName;
  if (named) {
    if (named.source !== "name") {
      out.push(productViolation(product, "size-source", `sizeFromName.source es ${named.source}.`));
    }
    if ("confidence" in named || "verified" in named) {
      out.push(productViolation(product, "size-verified", "El tamaño del nombre no se verifica."));
    }
  }
  const derived = product.derivedUnitPrice;
  if (derived) {
    if (derived.source !== "derived") {
      out.push(productViolation(product, "derived-source", `derivedUnitPrice.source es ${derived.source}.`));
    }
    if (!named || product.price == null) {
      out.push(productViolation(product, "derived-without-name", "Hay un precio derivado sin tamaño del nombre o sin precio."));
    } else if (derived.pricePerUnit !== round2(product.price / named.amount) || derived.unit !== named.unit) {
      out.push(productViolation(product, "derived-mismatch", `Derivado ${derived.pricePerUnit}/${derived.unit} no es price/tamaño.`));
    }
  }
  if (product.unitPrice && product.unitPrice.source !== "site") {
    out.push(productViolation(product, "site-unit-source", `unitPrice.source es ${product.unitPrice.source}.`));
  }
  return out;
}

export function checkSearch(result: SearchResult): Violation[] {
  const out = result.products.flatMap((product) => checkProduct(product));
  const span = priceSpan(result.products.map((product) => product.price));
  const published = result.priceRange ?? null;
  if (JSON.stringify(span) !== JSON.stringify(published)) {
    out.push({
      code: "range-mismatch",
      store: result.store,
      detail: `priceRange ${JSON.stringify(published)} no es el mínimo y máximo de los precios publicados ${JSON.stringify(span)}.`,
    });
  }
  return out;
}

export function checkCompare(groups: CompareGroup[]): Violation[] {
  const out: Violation[] = [];
  for (const group of groups) {
    const eans = group.offers.map((offer) => offer.product.ean?.trim() || "");
    if (!group.ean || new Set(eans).size !== 1 || eans[0] !== group.ean) {
      out.push({
        code: "ean-group",
        name: group.ean,
        detail: "El grupo no junta un único EAN exacto.",
      });
    }
    const span = priceSpan(group.offers.map((offer) => offer.product.price));
    if (JSON.stringify(group.priceRange) !== JSON.stringify(span)) {
      out.push({
        code: "group-range",
        name: group.ean,
        detail: `El rango del grupo ${JSON.stringify(group.priceRange)} no es el mínimo y máximo de góndola ${JSON.stringify(span)}.`,
      });
    }
    for (const offer of group.offers) out.push(...checkProduct(offer.product));
    const extra = bannedFields(group);
    if (extra.length) {
      out.push({ code: "banned-field", name: group.ean, detail: `El grupo trae ${extra.join(", ")}.` });
    }
  }
  return out;
}

export function violationKey(violation: Violation): string {
  return `${violation.code}|${violation.store || ""}|${violation.name || ""}|${violation.detail}`;
}
