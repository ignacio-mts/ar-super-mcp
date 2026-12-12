import { headMatchesQuery, priceUnlessUnrelated, productHead } from "../core/fallback.js";
import { consensusOverrodeExplicitName } from "../core/offer-unit.js";
import { containerCount, countTimesMass, detachedMassCount, parsePackSize, pieceCountBesideSize, priceSpan } from "../core/money.js";
import type { Product, SearchResult, SetPriceRange } from "../core/types.js";
import { priceInGroupRange, type CompareGroup, type CompareOffer } from "../stores/compare.js";

export interface Violation {
  code: string;
  store?: string;
  name?: string;
  detail: string;
}

export interface UnitBounds {
  minPerKg: number;
  maxPerKg: number;
  minPerL: number;
  maxPerL: number;
  maxKg: number;
  maxL: number;
  maxUn: number;
  maxM: number;
}

export const DEFAULT_BOUNDS: UnitBounds = {
  minPerKg: 100,
  maxPerKg: 200_000,
  minPerL: 100,
  maxPerL: 200_000,
  maxKg: 25,
  maxL: 20,
  maxUn: 96,
  maxM: 1000,
};

const FOOD_QUERY = /pollo|azucar|atun|manzana|papa|galletit|yerba|leche|arroz|aceite|fideo|cerveza|queso|huevo|cafe|harina|(^| )te($| )/;
const CLEANING_QUERY = /lavandina|jabon/;
const OFF_FOOD = /mascota|perfum|limpieza|juguete/;
const SAME_FOOD_TOP = /fresco|congelad|carnic|ave|fiambre/;

function productViolation(product: Product, code: string, detail: string): Violation {
  return { code, store: product.store, name: product.name, detail };
}

function usable(product: Product): boolean {
  return product.available && product.priceReliable !== false && (product.price ?? 0) > 0;
}

/** El nombre no declara un peso ni dice que el precio es por kilo. */
function nameLacksMass(name: string): boolean {
  const text = name.toLowerCase();
  if (/\d+(?:[.,]\d+)?\s*(?:kgm|kg|kgs|kilo|kilos|g|gr|grs|grm|gramos)\b/.test(text)) return false;
  if (/\d+(?:[.,]\d+)?\s*k\b/.test(text) || /\d+\s*\/\s*\d+\s*k\b/.test(text)) return false;
  if (/x\s*k(?:g|ilo)s?\b|\bpor\s+k(?:g|ilo)s?\b|\baprox\b|\bgranel\b/.test(text)) return false;
  return true;
}

/** Café, té y condimentos se pagan mucho más caros por kilo que el arroz o la leche. */
const HIGH_CEILING: Array<{ test: RegExp; maxPerKg: number }> = [
  { test: /\b(cafe|cafes)\b|nescafe|cafe instant/, maxPerKg: 1_000_000 },
  { test: /\b(condimento|condimentos|especia|especias|pimienta|azafran|oregano|comino|canela|curcuma)\b/, maxPerKg: 2_000_000 },
  { test: /\b(te|tes|infusion|infusiones)\b/, maxPerKg: 1_000_000 },
];

function plainText(value: string): string {
  return value.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
}

export function boundsFor(product: Product, unit: "kg" | "l", bounds: UnitBounds = DEFAULT_BOUNDS): { min: number; max: number } {
  const min = unit === "kg" ? bounds.minPerKg : bounds.minPerL;
  const max = unit === "kg" ? bounds.maxPerKg : bounds.maxPerL;
  if (unit !== "kg") return { min, max };
  const blob = plainText(`${product.name} ${(product.categories || []).join(" ")}`);
  const special = HIGH_CEILING.find((entry) => entry.test.test(blob));
  return { min, max: special ? Math.max(max, special.maxPerKg) : max };
}

function foodQuery(query: string): boolean {
  const text = query.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
  if (CLEANING_QUERY.test(text)) return false;
  return FOOD_QUERY.test(text);
}

function checkProduct(product: Product, query: string, bounds: UnitBounds): Violation[] {
  const out: Violation[] = [];
  if (product.price == null && product.unit) {
    out.push(productViolation(product, "price-null-has-unit", "Sin precio de góndola no hay precio por unidad ni etiqueta."));
  }
  const unit = product.unit;
  if (unit) {
    if (!(unit.amount > 0)) {
      out.push(productViolation(product, "size-not-positive", `Tamaño ${unit.amount} ${unit.unit}.`));
    }
    const caps: Record<string, number> = { kg: bounds.maxKg, l: bounds.maxL, un: bounds.maxUn, m: bounds.maxM };
    const cap = caps[unit.unit];
    if (cap != null && unit.amount > cap) {
      out.push(productViolation(product, "size-absurd", `${unit.amount} ${unit.unit} pasa el tope de ${cap}.`));
    }
    const catalogSellsByKilo = /measurement|gramaje/i.test(unit.specSource || "");
    if (unit.unit === "kg" && unit.amount === 1 && nameLacksMass(product.name) && !catalogSellsByKilo) {
      out.push(productViolation(product, "default-1kg", "Quedó en 1 kg y el nombre no trae un peso."));
    }
    if (product.price != null && (unit.unit === "kg" || unit.unit === "l")) {
      const band = boundsFor(product, unit.unit, bounds);
      if (unit.pricePerUnit < band.min || unit.pricePerUnit > band.max) {
        out.push(
          productViolation(product, "unit-price-bounds", `$${unit.pricePerUnit}/${unit.unit} fuera de ${band.min}–${band.max}.`),
        );
      }
    }
    const named = parsePackSize(product.name);
    if (named && (named.unit === "kg" || named.unit === "l") && named.unit === unit.unit && named.amount > 0) {
      const gap = Math.abs(named.amount - unit.amount) / named.amount;
      const source = unit.specSource || "";
      const sheet = /unidad\s*de\s*medida|unidadmedida|gramaje|product_format/i.test(source);
      const backed = /precioporund/i.test(source);
      const pieces = pieceCountBesideSize(product.name);
      const ratio = unit.amount / named.amount;
      const pieceOk = pieces != null && Math.abs(ratio - pieces) / pieces <= 0.08;
      const detached = detachedMassCount(product.name);
      const counted = countTimesMass(product.name) ?? (detached ? { count: detached, each: named.amount } : undefined);
      const countedTotal = counted ? counted.count * counted.each : 0;
      // 1 kg no confirma 3 × 324 g. El total tiene que ser ese kilo, no uno parecido.
      const placeholderTotal = Math.abs(unit.amount - 1) <= 0.001 && countedTotal > 0 && Math.abs(countedTotal - 1) > 0.02;
      const countOk = countedTotal > 0 && Math.abs(unit.amount - countedTotal) / countedTotal <= 0.08 && !placeholderTotal;
      if (gap > 0.08 && sheet && !backed && !pieceOk && !countOk) {
        out.push(
          productViolation(
            product,
            "sheet-overrode-name",
            `El nombre dice ${named.amount} ${named.unit} y la ficha publicó ${unit.amount} ${unit.unit} sin que PrecioPorUnd lo confirme.`,
          ),
        );
      }
    }
    const namedVolume = parsePackSize(product.name);
    if (
      namedVolume?.unit === "l" &&
      unit.unit === "kg" &&
      /\b(aceites?|leche|cerveza|aguas?|gaseosas?|jugos?|vinagre|vinos?|sidra|mayonesa)\b/i.test(product.name)
    ) {
      out.push(
        productViolation(
          product,
          "volume-published-as-kg",
          `El nombre dice ${namedVolume.amount} l y se publicó ${unit.amount} kg.`,
        ),
      );
    }
    const times = detachedMassCount(product.name);
    if (times && namedVolume?.unit === "kg" && unit.unit === "kg" && namedVolume.amount > 0) {
      const total = namedVolume.amount * times;
      const multiplied = /gramaje|precioporund|unitmultiplier|medicion|product_format|consenso/i.test(unit.specSource || "");
      if (
        !multiplied &&
        Math.abs(unit.amount - total) / total <= 0.08 &&
        Math.abs(unit.amount - namedVolume.amount) / namedVolume.amount > 0.08
      ) {
        out.push(
          productViolation(
            product,
            "pack-multiplied-without-corroboration",
            `${product.name} multiplicó x${times} por el peso y la ficha no confirma ese total.`,
          ),
        );
      }
    }
    if (
      foodQuery(query) &&
      product.price != null &&
      product.price > 500 &&
      unit.unit === "kg" &&
      unit.amount > 0 &&
      unit.amount < 0.005 &&
      !/consenso/i.test(unit.specSource || "")
    ) {
      out.push(
        productViolation(
          product,
          "tiny-food-size",
          `${unit.amount} kg es menos de 5 g y el precio es $${product.price}. Sin consenso de EAN no se compara por kilo.`,
        ),
      );
    }
    const beside = product.name.match(/(\d+(?:[.,]\d+)?)\s*(?:g|gr|grs|grm|gramos)\s+(\d+)\s*u\b/i);
    if (beside && unit.unit === "kg") {
      const grams = Number(beside[1].replace(",", ".")) / 1000;
      const count = Number(beside[2]);
      const multiplied = grams * count;
      const source = unit.specSource || "";
      const corroborated = /gramaje|unitmultiplier|medicion/i.test(source);
      if (count >= 2 && multiplied > 0 && Math.abs(unit.amount - multiplied) / multiplied <= 0.08 && !corroborated) {
        out.push(
          productViolation(
            product,
            "pack-multiplied-without-corroboration",
            `${product.name} quedó en ${unit.amount} kg, ${count} veces el peso, sin ficha que lo confirme.`,
          ),
        );
      }
    }
    const leading = product.name.match(/[x×]\s*(\d+)\s+(\d+(?:[.,]\d+)?)\s*(?:g|gr|grs|grm|gramos)\b/i);
    if (leading && unit.unit === "kg") {
      const count = Number(leading[1]);
      const grams = Number(leading[2].replace(",", ".")) / 1000;
      const multiplied = grams * count;
      const source = unit.specSource || "";
      const corroborated = /gramaje|unitmultiplier|medicion/i.test(source);
      if (count >= 2 && multiplied > 0 && Math.abs(unit.amount - multiplied) / multiplied <= 0.08 && !corroborated) {
        out.push(
          productViolation(
            product,
            "pack-multiplied-without-corroboration",
            `${product.name} multiplicó x${count} por el peso y la ficha no confirma ese total.`,
          ),
        );
      }
    }
  }
  if (foodQuery(query) && !product.unrelated && usable(product)) {
    const blob = `${product.name} ${(product.categories || []).join(" ")}`.toLowerCase();
    if (OFF_FOOD.test(blob)) {
      out.push(productViolation(product, "off-food-in-range", "Mascotas, perfumería, limpieza o juguetes no entran al rango de una búsqueda de comida."));
    }
  }
  if (foodQuery(query) && product.unrelated && usable(product)) {
    const top = (product.categories || [])[0]?.split("/").find((part) => part.trim())?.toLowerCase() || "";
    const name = product.name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
    const token = query.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
    const withoutNegation = name.replace(new RegExp(`sin\\s+${token}\\b`, "g"), " ");
    const mentions = withoutNegation.includes(token);
    const flavored = new RegExp(`(?:sabor|aroma)\\s+${token}\\b`).test(name);
    if (mentions && !flavored && SAME_FOOD_TOP.test(top)) {
      out.push(
        productViolation(product, "food-form-unrelated", "Es el alimento buscado en fresco o congelados y quedó como no relacionado."),
      );
    }
  }
  return out;
}

export function checkSearch(result: SearchResult, bounds: UnitBounds = DEFAULT_BOUNDS): Violation[] {
  const out: Violation[] = [];
  for (const product of result.products) out.push(...checkProduct(product, result.query, bounds));
  const ranked = result.products.filter((product) => product.available && !product.unrelated);
  const top =
    ranked.find((product) => headMatchesQuery(product, result.query)) ||
    ranked.find((product) => productHead(product) != null);
  if (top?.outlier) {
    out.push(productViolation(top, "top-outlier", "El producto que mejor coincide con la búsqueda no puede salir del rango por outlier."));
  }
  const span = priceSpan(result.products.map((product) => (product.outlier ? null : priceUnlessUnrelated(product))));
  if (result.priceRange?.minPrice != null && span?.minPrice != null && result.priceRange.minPrice < span.minPrice - 0.01) {
    out.push({
      code: "unrelated-in-root",
      store: result.store,
      detail: `El mínimo $${result.priceRange.minPrice} es menor que el de los productos relacionados ($${span.minPrice}).`,
    });
  }
  if (result.priceRange?.maxPrice != null && span?.maxPrice != null && result.priceRange.maxPrice > span.maxPrice + 0.01) {
    out.push({
      code: "unrelated-in-root",
      store: result.store,
      detail: `El máximo $${result.priceRange.maxPrice} es mayor que el de los productos relacionados ($${span.maxPrice}).`,
    });
  }
  return out;
}

function leafOf(product: Product): string {
  let leaf = "";
  for (const category of product.categories ?? []) {
    const parts = category.split("/").map((part) => part.trim().toLowerCase()).filter(Boolean);
    const last = parts[parts.length - 1] || "";
    if (last.length > leaf.length) leaf = last;
  }
  return leaf;
}

/** 2,838 l en un six-pack y 0,473 l en la lata son el mismo envase, no dos tamaños rotos. */
function packCountsExplain(products: Product[]): boolean {
  const rows = products.flatMap((product) => {
    const amount = product.unit?.amount || 0;
    if (!(amount > 0)) return [];
    return [{ amount, count: containerCount(product.name) ?? 1 }];
  });
  if (rows.length < 2 || rows.every((row) => row.count === rows[0]?.count)) return false;
  const per = rows.map((row) => row.amount / row.count);
  const low = Math.min(...per);
  const high = Math.max(...per);
  return low > 0 && high / low <= 1.25;
}

function sameType(left: CompareGroup, right: CompareGroup): boolean {
  if (!left.comparableUnit || left.comparableUnit !== right.comparableUnit) return false;
  const a = left.offers.find((offer) => usable(offer.product));
  const b = right.offers.find((offer) => usable(offer.product));
  if (!a || !b) return false;
  return (productHead(a.product) || "") === (productHead(b.product) || "") && leafOf(a.product) === leafOf(b.product);
}

export function checkCompare(
  query: string,
  groups: CompareGroup[],
  root: SetPriceRange | null,
  bounds: UnitBounds = DEFAULT_BOUNDS,
): Violation[] {
  const out: Violation[] = [];
  for (const group of groups) {
    for (const offer of group.offers) out.push(...checkProduct(offer.product, query, bounds));
    const unrelatedGroup = group.offers.length > 0 && group.offers.every((offer) => offer.product.unrelated);
    if (unrelatedGroup && group.priceRange) {
      out.push({
        code: "unrelated-has-range",
        name: group.name,
        detail: "Un grupo no relacionado no puede tener priceRange.",
      });
    }
    const priced = group.offers.filter((offer) => usable(offer.product));
    const idle = group.offers.filter((offer) => !usable(offer.product));
    if (group.ean && priced.length && idle.length) {
      const units = priced.map((offer) => offer.product.unit?.unit).filter((unit): unit is NonNullable<typeof unit> => unit != null);
      if (units.length === priced.length && new Set(units).size === 1 && group.comparableUnit == null) {
        out.push({
          code: "oos-broke-unit",
          name: group.name,
          detail: `Las ofertas con precio coinciden en ${units[0]} y una sin stock dejó comparableUnit en null.`,
        });
      }
    }
    if (priced.length < 3 && priced.some((offer) => offer.outlier)) {
      const peers = groups.filter((other) => sameType(group, other)).length;
      if (peers < 3) {
        out.push({
          code: "outlier-small-group",
          name: group.name,
          detail: "Un grupo con menos de 3 ofertas no es outlier si no hay al menos 3 grupos del mismo tipo.",
        });
      }
    }
    const range = group.priceRange;
    if (range) {
      const shelf = (offer: CompareOffer): number | null => {
        const price = offer.product.price;
        if (!(price != null && price > 0) || !offer.product.available || offer.product.priceReliable === false || offer.product.unrelated) {
          return null;
        }
        return price;
      };
      for (const edge of [range.minPrice, range.maxPrice]) {
        const atEdge = group.offers.filter((offer) => {
          const price = shelf(offer);
          return price != null && Math.abs(price - edge) < 0.01;
        });
        if (atEdge.length > 0 && atEdge.every((offer) => offer.outlier || offer.product.outlier)) {
          out.push({
            code: "outlier-sets-range",
            name: group.name,
            detail: `Una oferta marcada como outlier fija el precio $${edge} del rango del grupo.`,
          });
        }
      }
    }
  }
  const expected = priceSpan(groups.flatMap((group) => group.offers.map((offer) => priceInGroupRange(offer, group))));
  const published = root ?? null;
  const same =
    (published == null && expected == null) ||
    (published != null &&
      expected != null &&
      published.minPrice === expected.minPrice &&
      published.maxPrice === expected.maxPrice);
  if (!same) {
    out.push({
      code: "unrelated-in-root",
      detail: `El rango de la comparación (${published?.minPrice ?? "null"}–${published?.maxPrice ?? "null"}) no es el de las ofertas relacionadas.`,
    });
  }
  const byEan = new Map<string, Product[]>();
  for (const group of groups) {
    if (!group.ean) continue;
    const list = byEan.get(group.ean) ?? [];
    for (const offer of group.offers) {
      if (offer.product.unit && offer.product.unit.amount > 0) list.push(offer.product);
    }
    byEan.set(group.ean, list);
  }
  for (const [ean, products] of byEan) {
    const amounts = products.map((product) => product.unit?.amount || 0).filter((amount) => amount > 0);
    if (amounts.length < 2) continue;
    const min = Math.min(...amounts);
    const max = Math.max(...amounts);
    if (min > 0 && max / min > 2 && !packCountsExplain(products)) {
      out.push({
        code: "ean-size-diverges",
        name: products[0]?.name,
        detail: `El EAN ${ean} mide ${min} en una cadena y ${max} en otra.`,
      });
    }
    for (const product of products) {
      const published = product.unit;
      if (!published || published.specSource !== "ean:consenso") continue;
      if (published.unit !== "kg" && published.unit !== "l") continue;
      if (!consensusOverrodeExplicitName(product.name, published.amount, published.unit)) continue;
      out.push({
        code: "consensus-overrode-explicit",
        name: product.name,
        detail: `El consenso de EAN publicó ${published.amount} ${published.unit} y el nombre ya dice otro tamaño.`,
      });
    }
  }
  for (const group of groups) {
    if (!group.ean) continue;
    const flags = group.offers.map((offer) => offer.product.unrelated === true);
    if (flags.some(Boolean) && flags.some((flag) => !flag)) {
      out.push({
        code: "ean-relatedness-diverges",
        name: group.name,
        detail: `El EAN ${group.ean} está relacionado en una cadena y no en otra.`,
      });
    }
  }
  return out;
}

export function violationKey(violation: Violation): string {
  return [violation.code, violation.store || "", violation.name || "", violation.detail].join("|");
}
