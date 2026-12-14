import { round2 } from "./money.js";
import type { BaseUnit, DerivedUnitPrice, NameSize } from "./types.js";

const MASS: Record<string, number> = {
  kg: 1,
  kgs: 1,
  kgm: 1,
  kilo: 1,
  kilos: 1,
  g: 0.001,
  gr: 0.001,
  grs: 0.001,
  grm: 0.001,
  grms: 0.001,
  gramo: 0.001,
  gramos: 0.001,
};

const VOLUME: Record<string, number> = {
  l: 1,
  lt: 1,
  lts: 1,
  ltr: 1,
  ltrs: 1,
  litro: 1,
  litros: 1,
  ml: 0.001,
  mlt: 0.001,
  mls: 0.001,
  cc: 0.001,
  cm3: 0.001,
};

const LENGTH: Record<string, number> = {
  m: 1,
  mt: 1,
  mts: 1,
  metro: 1,
  metros: 1,
};

const UNIT_ALT = Object.keys({ ...MASS, ...VOLUME, ...LENGTH })
  .sort((left, right) => right.length - left.length)
  .join("|");

const MEASURE = new RegExp(String.raw`(\d+(?:[.,]\d+)?)\s*(${UNIT_ALT})\b`, "i");
const COUNT_WORD = /(\d+)\s*(?:unidades|unidad|unid|uds|ud|uni|un|u)\b/i;
const COUNT_LEADING = /(\d+)\s*[x×]\s*\d/i;
// El número tiene que ser completo: "x 250 g" no puede leer 25 y dejar el 0 afuera.
const COUNT_TRAILING = /(?:^|\s)[x×]\s*(\d+)(?!\d)(?!\s*(?:kg|kgs|g|gr|grs|ml|mls|cc|l|lt|lts|mts|m)\b)/i;

function parseDecimal(raw: string): number {
  let text = raw.trim();
  if (text.includes(",") && text.includes(".")) {
    text = text.lastIndexOf(",") > text.lastIndexOf(".") ? text.replace(/\./g, "").replace(",", ".") : text.replace(/,/g, "");
  } else if (text.includes(",")) {
    text = text.replace(",", ".");
  }
  const value = Number(text);
  return Number.isFinite(value) ? value : Number.NaN;
}

function roundAmount(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

function toBase(quantity: number, token: string): { amount: number; unit: BaseUnit } | null {
  const key = token.toLowerCase();
  if (key in MASS) return { amount: roundAmount(quantity * MASS[key]), unit: "kg" };
  if (key in VOLUME) return { amount: roundAmount(quantity * VOLUME[key]), unit: "l" };
  if (key in LENGTH) return { amount: roundAmount(quantity * LENGTH[key]), unit: "m" };
  return null;
}

function readCount(name: string): number | undefined {
  const word = name.match(COUNT_WORD);
  if (word) return Number(word[1]);
  const leading = name.match(COUNT_LEADING);
  if (leading) return Number(leading[1]);
  const trailing = name.match(COUNT_TRAILING);
  if (trailing) return Number(trailing[1]);
  return undefined;
}

/**
 * El primer peso, volumen o largo del nombre, más un conteo si está escrito aparte.
 * No multiplica el pack: "6 x 80 g" queda en 0,08 kg y count 6.
 * Si solo hay un conteo ("6 uni"), la unidad es `un`.
 */
export function parseNameSize(name: string): NameSize | undefined {
  const measure = name.match(MEASURE);
  const count = readCount(name);
  if (measure) {
    const quantity = parseDecimal(measure[1]);
    const base = Number.isFinite(quantity) ? toBase(quantity, measure[2]) : null;
    if (!base || !(base.amount > 0)) return undefined;
    const size: NameSize = { amount: base.amount, unit: base.unit, source: "name" };
    if (count != null && count > 0 && base.unit !== "un") size.count = count;
    return size;
  }
  if (count != null && count > 0) return { amount: count, unit: "un", source: "name" };
  return undefined;
}

export function nameSizeFields(
  name: string,
  price: number | null,
): { sizeFromName?: NameSize; derivedUnitPrice?: DerivedUnitPrice } {
  const sizeFromName = parseNameSize(name);
  if (!sizeFromName) return {};
  if (price == null || !(sizeFromName.amount > 0)) return { sizeFromName };
  return {
    sizeFromName,
    derivedUnitPrice: {
      pricePerUnit: round2(price / sizeFromName.amount),
      unit: sizeFromName.unit,
      source: "derived",
    },
  };
}
