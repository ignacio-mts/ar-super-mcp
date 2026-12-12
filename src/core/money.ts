import type { BaseUnit, UnitPrice } from "./types.js";

const MASS_TO_KG: Record<string, number> = {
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

const VOL_TO_L: Record<string, number> = {
  l: 1,
  lt: 1,
  lts: 1,
  ltr: 1,
  ltrs: 1,
  litro: 1,
  litros: 1,
  ml: 0.001,
  mlt: 0.001,
  cc: 0.001,
  cm3: 0.001,
  // "2000c" es 2000 cm³. Va última en la alternancia, así "cc" y "cm3" ganan.
  c: 0.001,
};

const UNIT_ALT = Object.keys({ ...MASS_TO_KG, ...VOL_TO_L })
  .sort((a, b) => b.length - a.length)
  .join("|");

const SINGLE = new RegExp(
  String.raw`(\d+(?:[.,]\d+)?)\s*(${UNIT_ALT})\b`,
  "gi",
);

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function formatArs(value: number): string {
  const negative = value < 0;
  const abs = Math.abs(round2(value));
  const [ints, dec] = abs.toFixed(2).split(".");
  const withDots = ints.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const tail = dec === "00" ? "" : "," + dec;
  return `${negative ? "-" : ""}$${withDots}${tail}`;
}

export function parseMoney(input: unknown): number | undefined {
  if (typeof input === "number" && Number.isFinite(input)) return input;
  if (typeof input !== "string") return undefined;
  const match = input.replace(/\s/g, "").match(/-?\d[\d.,]*/);
  if (!match) return undefined;
  let raw = match[0];
  if (/,\d{1,2}$/.test(raw)) raw = raw.replace(/\./g, "").replace(",", ".");
  else if (/\.\d{1,2}$/.test(raw)) raw = raw.replace(/,/g, "");
  else raw = raw.replace(/[.,]/g, "");
  const value = Number(raw);
  return Number.isFinite(value) ? value : undefined;
}

export function normalizePostal(input?: string): string {
  const raw = (input || process.env.AR_SUPER_POSTAL_CODE || "1425").trim();
  const match = raw.match(/\d{4}/);
  return match ? match[0] : "1425";
}

/**
 * VTEX a veces manda el precio en centavos (214050 para un Fresh de $2590,
 * que es el neto sin IVA × 100). Solo se divide si el resultado queda
 * en el mismo orden que el precio de venta.
 */
export function pesosFromMaybeCents(value: number, selling: number): number {
  if (!(value > 0)) return value;
  if (!(selling > 0)) return round2(value);
  const ratio = value / selling;
  if (ratio >= 20 && ratio <= 200) {
    const pesos = value / 100;
    const relative = pesos / selling;
    if (relative >= 0.5 && relative <= 5) return round2(pesos);
  }
  return round2(value);
}

/**
 * Jumbo, Disco y Vea mandan el listPrice sin IVA (precio / 1,21), a veces
 * además en centavos. Después de pasar a pesos, si × 1,21 cae justo en el
 * precio de venta (o en un entero por encima), se publica con IVA.
 * El resultado nunca queda por debajo del precio de venta.
 */
export function grossListPrice(list: number, selling: number): number {
  if (!(list > 0)) return selling > 0 ? round2(selling) : 0;
  if (!(selling > 0)) return round2(list);
  const withIva = list * 1.21;
  const ivaLandsOnShelf = Math.abs(withIva - selling) / selling <= 0.015;
  const ratio = list / selling;
  const typicalNet = ratio >= 0.78 && ratio <= 0.9;
  const ivaIsRound = Math.abs(withIva - Math.round(withIva)) < 0.05;
  const listIsRound = Math.abs(list - Math.round(list)) < 0.05;
  const netOfHigherList = !listIsRound && ivaIsRound && withIva >= selling * 0.98 && withIva <= selling * 5;
  if (ivaLandsOnShelf) return round2(selling);
  if (typicalNet || netOfHigherList) {
    return round2(Math.max(Math.round(withIva), selling));
  }
  return round2(Math.max(list, selling));
}

export function normalizeShelfPrices(price: number, listPrice: number): { price: number; listPrice: number } {
  let selling = Number.isFinite(price) ? price : 0;
  let list = Number.isFinite(listPrice) ? listPrice : selling;
  if (selling > 0) list = pesosFromMaybeCents(list, selling);
  if (!Number.isFinite(list) || list <= 0) list = selling;
  if (selling > 0) list = grossListPrice(list, selling);
  if (list < selling) list = selling;
  return { price: round2(selling), listPrice: round2(list) };
}

/** Precio de góndola publicable. Cero o negativo no es un precio: queda null. */
export function publishPrice(price: number): number | null {
  if (!(price > 0)) return null;
  return round2(price);
}

export function priceSpan(prices: Array<number | null | undefined>): { minPrice: number; maxPrice: number } | null {
  const nums = prices.filter((price): price is number => price != null && price > 0);
  if (!nums.length) return null;
  return { minPrice: round2(Math.min(...nums)), maxPrice: round2(Math.max(...nums)) };
}

export function fromCents(value: number): number {
  return round2(value / 100);
}

function roundAmount(value: number): number {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/** 3 veces la mediana o más, o un tercio o menos. Adentro de esa banda no se marca. */
export function farFromMedian(value: number, mid: number): boolean {
  if (!(mid > 0) || !(value > 0)) return false;
  return value >= mid * 3 || value * 3 <= mid;
}

export interface PackSize {
  amount: number;
  unit: BaseUnit;
  rolls?: number;
  metersPerRoll?: number;
}

function pack(size: PackSize, price: number): UnitPrice | null {
  const { amount, unit } = size;
  // Precio 0 no es un precio: no se publica "$0/kg" cuando la góndola quedó null.
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(price) || price <= 0) return null;
  // El precio se divide por la cantidad entera. Redondear antes (13,5 g → 0,014 kg) cambia el $/kg.
  const pricePerUnit = round2(price / amount);
  const normalized = roundAmount(amount);
  const amountLabel = Number.isInteger(normalized) ? String(normalized) : String(normalized).replace(".", ",");
  const rolls = size.rolls && size.rolls > 0 ? size.rolls : undefined;
  const metersPerRoll = size.metersPerRoll && size.metersPerRoll > 0 ? roundAmount(size.metersPerRoll) : undefined;
  const pricePerRoll = rolls ? round2(price / rolls) : undefined;
  const rollLabel =
    rolls && metersPerRoll
      ? `, ${rolls} × ${Number.isInteger(metersPerRoll) ? metersPerRoll : String(metersPerRoll).replace(".", ",")} m`
      : rolls
        ? `, ${rolls} rollos`
        : "";
  const perRollLabel = pricePerRoll != null && unit === "m" ? ` · ${formatArs(pricePerRoll)}/rollo` : "";
  return {
    amount: normalized,
    unit,
    pricePerUnit,
    label: `${formatArs(pricePerUnit)}/${unit} (${amountLabel} ${unit}${rollLabel})${perRollLabel}`,
    ...(rolls ? { rolls } : {}),
    ...(metersPerRoll ? { metersPerRoll } : {}),
    ...(pricePerRoll != null ? { pricePerRoll } : {}),
  };
}

const LENGTH_TO_M: Record<string, number> = {
  m: 1,
  mt: 1,
  mts: 1,
  metro: 1,
  metros: 1,
};

function toBase(quantity: number, unitRaw: string): { amount: number; unit: BaseUnit } | null {
  const unit = unitRaw.toLowerCase();
  if (MASS_TO_KG[unit] != null) return { amount: quantity * MASS_TO_KG[unit], unit: "kg" };
  if (VOL_TO_L[unit] != null) return { amount: quantity * VOL_TO_L[unit], unit: "l" };
  if (LENGTH_TO_M[unit] != null) return { amount: quantity * LENGTH_TO_M[unit], unit: "m" };
  return null;
}

function parseNumber(raw: string): number {
  return Number(raw.replace(",", "."));
}

const ROLL_WORD = String.raw`(?:rollos|rollo|unidades|unidad|uni|un|uds|ud|u)`;
const PIECE_WORD = String.raw`(?:unidades|unidad|uni|un|uds|ud|u)`;
// Saquitos, sobres y filtros van adentro del paquete: no son envases con tamaño propio.
const INNER_WORD = String.raw`(?:saquitos|saquito|sobres|sobre|filtros|filtro)`;

function rollCount(source: string): number | undefined {
  const labeled = [...source.matchAll(new RegExp(String.raw`(\d+)\s*${ROLL_WORD}\b`, "gi"))];
  if (!labeled.length) return undefined;
  const count = Number(labeled[labeled.length - 1][1]);
  return count > 0 && count <= 80 ? count : undefined;
}

function leadRolls(before: string): number | undefined {
  const lead = before.match(/(\d+)\s*[x×]\s*$/) || before.match(/[x×]\s*(\d+)\s*$/);
  if (!lead) return undefined;
  const count = Number(lead[1]);
  return count > 0 && count <= 80 ? count : undefined;
}

/** Metros totales = rollos × metros por rollo. "4 Un", "6u" y "4 Ud." cuentan como rollos. */
function parseLength(source: string): PackSize | null {
  if (/servillet|pa[nñ]uel|toallita/.test(source)) return null;
  const meter = source.match(/(\d+(?:[.,]\d+)?)\s*(metros|mts|metro|mt|m)(?![²2a-z])/i);
  if (!meter || meter.index == null) return null;
  const each = parseNumber(meter[1]);
  if (!(each > 0)) return null;
  const after = source.slice(meter.index + meter[0].length);
  const trailing = after.match(/^\s*[x×]\s*(\d+)\b/);
  const trailingCount = trailing && Number(trailing[1]) > 0 && Number(trailing[1]) <= 80 ? Number(trailing[1]) : undefined;
  const count = leadRolls(source.slice(0, meter.index)) ?? rollCount(source) ?? trailingCount ?? 1;
  return {
    amount: each * count,
    unit: "m",
    ...(count > 1 ? { rolls: count, metersPerRoll: each } : {}),
  };
}

function parsePaperGrid(source: string): PackSize | null {
  if (!/papel|higien|rollo/.test(source)) return null;
  const grid = source.match(/(\d+)\s*[x×]\s*(\d+)(?!\s*(?:ml|g|gr|kg|l)\b)/i);
  if (!grid) return null;
  const rolls = Number(grid[1]);
  const each = Number(grid[2]);
  if (!(rolls >= 2 && rolls <= 48 && each >= 4 && each <= 400)) return null;
  return { amount: rolls * each, unit: "m", rolls, metersPerRoll: each };
}

/** Servilletas, pañuelos y toallitas no son rollos: "80 u" son unidades. */
export function isRollProduct(text: string): boolean {
  const source = text.toLowerCase();
  if (/servillet|pa[nñ]uel|toallita|toallitas/.test(source)) return false;
  return /papel|higien|rollo/.test(source);
}

function parseCount(source: string): PackSize | null {
  const countWord = rollCount(source);
  if (countWord && countWord >= 1) {
    if (isRollProduct(source)) return { amount: countWord, unit: "un", rolls: countWord };
    return { amount: countWord, unit: "un" };
  }
  const bare = source.match(/(\d+)\s*[x×](?!\s*\d)\b/);
  if (!bare) return null;
  const count = Number(bare[1]);
  if (!(count >= 2 && count <= 48)) return null;
  if (!isRollProduct(source)) return { amount: count, unit: "un" };
  return { amount: count, unit: "un", rolls: count };
}

function pieceAfter(source: string, end: number): boolean {
  return new RegExp(String.raw`^\s*${PIECE_WORD}\b`, "i").test(source.slice(end));
}

function innerAfter(source: string, end: number): boolean {
  return new RegExp(String.raw`^\s*${INNER_WORD}\b`, "i").test(source.slice(end));
}

/**
 * "80 g 3 u" trae un conteo al lado del tamaño. El nombre solo no multiplica:
 * 210 g 4 u es el paquete de 210 g. El conteo sirve para corroborar un total de la ficha.
 */
/**
 * "4u 95g" y "x5 108 g" y "20 x 500 gr": un conteo delante de un peso.
 * El peso puede ser cada unidad o el paquete. El gramaje o PrecioPorUnd lo deciden.
 */
export function countTimesMass(text: string): { count: number; each: number } | undefined {
  const source = text.toLowerCase().replace(/\s+/g, " ");
  const mass = String.raw`(?:kg|kgs|kilo|kilos|g|gr|grs|grm|gramos)`;
  const leading = source.match(new RegExp(String.raw`(\d+)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*${mass}\b`, "i"));
  const marked = source.match(new RegExp(String.raw`[x×]\s*(\d+)\s+(\d+(?:[.,]\d+)?)\s*${mass}\b`, "i"));
  const cups = source.match(
    new RegExp(String.raw`(\d+)\s*(?:unidades|unidad|uni|un|uds|ud|u)\s+(\d+(?:[.,]\d+)?)\s*${mass}\b`, "i"),
  );
  const hit = leading || marked || cups;
  if (!hit) return undefined;
  const count = Number(hit[1]);
  const quantity = parseNumber(hit[2]);
  const unit = hit[0].match(new RegExp(mass, "i"))?.[0] || "";
  const base = toBase(quantity, unit);
  if (!base || base.unit !== "kg" || !(count >= 2 && count <= 48) || !(base.amount > 0)) return undefined;
  return { count, each: base.amount };
}

export function pieceCountBesideSize(text: string): number | undefined {
  const source = text.toLowerCase().replace(/\s+/g, " ");
  const match = source.match(
    new RegExp(String.raw`(\d+(?:[.,]\d+)?)\s*(?:${UNIT_ALT})\s+(\d+)\s*${PIECE_WORD}\b`, "i"),
  );
  if (!match) return undefined;
  const count = Number(match[2]);
  return count >= 2 && count <= 48 ? count : undefined;
}

const MASS_UNIT = String.raw`(?:kg|kgs|kilo|kilos|g|gr|grs|grm|grms|gramos|gramo)`;

/** "x4 220 grs": lo que sigue es un peso, y ese peso es el paquete. "x6 473 ml" es volumen y sí multiplica. */
function followedByMassSize(source: string, end: number): boolean {
  return new RegExp(String.raw`^\s*\d+(?:[.,]\d+)?\s*${MASS_UNIT}\b`, "i").test(source.slice(end));
}

function followedByUnit(source: string, end: number): boolean {
  return new RegExp(String.raw`^\s*(${UNIT_ALT})\b`, "i").test(source.slice(end));
}

/**
 * La x está pegada a una palabra ("Px4", "Fx2"): es parte del nombre, no un pack.
 * Si esa letra cierra una unidad pegada a un número ("473mlx6", "2lx6"), sí multiplica.
 */
function multiplierStuckToWord(source: string, xAt: number): boolean {
  if (xAt <= 0) return false;
  if (!/[a-z]/.test(source[xAt - 1] || "")) return false;
  return !new RegExp(String.raw`\d\s*(?:${UNIT_ALT})$`, "i").test(source.slice(0, xAt));
}

/** "x3" separado del peso ("Pack Familiar X3 … 324 g"). "6 x 210 g" no entra: el conteo está pegado al tamaño. */
export function detachedMassCount(text: string): number | undefined {
  const source = text.toLowerCase().replace(/\s+/g, " ");
  const times = packMultiplier(source);
  if (!times) return undefined;
  if (!new RegExp(String.raw`\d+(?:[.,]\d+)?\s*${MASS_UNIT}\b`, "i").test(source)) return undefined;
  return times;
}

/** Latas o botellas: "473 cc 6 unidades", "473mlx6", "6 x 473 ml". Un "x3" de galletitas no. */
export function containerCount(text: string): number | undefined {
  const source = text.toLowerCase().replace(/\s+/g, " ");
  const take = (raw: string | undefined): number | undefined => {
    const value = Number(raw);
    return value >= 2 && value <= 48 ? value : undefined;
  };
  if (/\bsix\s*pack\b/.test(source)) return 6;
  const after = source.match(
    /(?:ml|cc|cm3|lts|litros|litro|lt)\s+(\d+)\s*(?:unidades|unidad|latas|lata|botellas|botella)\b/,
  );
  if (after) return take(after[1]);
  if (/(?:ml|cc|cm3|lts|litros|litro|lt)\b/.test(source)) {
    const word = source.match(/(\d+)\s*(?:unidades|unidad|latas|lata|botellas|botella)\b/);
    if (word) return take(word[1]);
  }
  const volX = source.match(/(?:ml|cc|cm3|lts|litros|litro|lt)\s*[x×]\s*(\d+)\b/);
  if (volX) return take(volX[1]);
  const nX = source.match(/(\d+)\s*[x×]\s*\d+(?:[.,]\d+)?\s*(?:ml|cc|cm3|lts|litros|litro|lt)\b/);
  if (nX) return take(nX[1]);
  const xVol = source.match(/[x×]\s*(\d+)\s+\d+(?:[.,]\d+)?\s*(?:ml|cc|cm3|lt)\b/);
  if (xVol) return take(xVol[1]);
  return undefined;
}

/** Aceite, leche o cerveza: el ml del nombre es volumen. Un polvo puede venderse por kilo. */
export function nameIsLiquid(name: string): boolean {
  return /\b(aceites?|leche|cerveza|aguas?|gaseosas?|jugos?|vinagre|vinos?|sidra|mayonesa|ketchup|salsas?|bebidas?)\b/i.test(
    name,
  );
}

/**
 * "x6" o "x 6" al lado de otro tamaño. "x 5 lts" no cuenta: el 5 es el
 * tamaño, no un multiplicador de esos litros. "x 6 un" tampoco: son
 * unidades adentro del paquete, no envases que se multiplican.
 * "Px4" tampoco: la x pegada a una letra que no es una unidad no multiplica,
 * y el tamaño que el nombre sí declara ("1kg") queda como está.
 */
function packMultiplier(source: string): number | undefined {
  const marker = new RegExp(String.raw`(?:pack\s+)?[x×]\s*(\d+)\b`, "gi");
  let count: number | undefined;
  for (const hit of source.matchAll(marker)) {
    if (hit.index == null) continue;
    const xAt = hit.index + hit[0].search(/[x×]/i);
    if (xAt < 0 || multiplierStuckToWord(source, xAt)) continue;
    const end = hit.index + hit[0].length;
    if (followedByUnit(source, end)) continue;
    if (followedByMassSize(source, end)) continue;
    if (pieceAfter(source, end) || innerAfter(source, end)) continue;
    const value = Number(hit[1]);
    if (value >= 2 && value <= 48) count = value;
  }
  return count;
}

/**
 * "<tamaño> pack x N" ya es el total del paquete.
 * "357 g pack x 3 u de 119 g" queda en 357 g: lo que sigue ("de 119 g") es cada unidad.
 * Un punto después de la unidad ("357g.", "357 gr.", "357 Grs.") no corta la regla.
 * Distinto de "pack 6 x 210 g", donde el número va antes del tamaño y sí se multiplica.
 */
function packTotal(source: string): PackSize | null {
  const match = source.match(
    new RegExp(
      String.raw`(\d+(?:[.,]\d+)?)\s*(${UNIT_ALT})\s*[:.]?\s*(?:paquete|packs?)\s*[x×]\s*\d+\b`,
      "i",
    ),
  );
  if (!match) return null;
  return toBase(parseNumber(match[1]), match[2]);
}

/** "x kg" / "x Kg." es el precio por un kilo, no un paquete de N kilos. */
export function nameSaysPerKilo(name: string): boolean {
  return /(?:^|[^a-z0-9])x\s*k(?:g|gs|gm|ilo|ilos)\b/i.test(name);
}

/** Bolsa, caja o bandeja: el peso del nombre es el paquete cerrado, no un pesable. */
export function nameSaysPackage(name: string): boolean {
  return /\b(bolsas?|paquetes?|cajas?|bandejas?|estuches?)\b/i.test(name);
}

/**
 * "1 kg" o "1 l" en la ficha, sin ese tamaño en el nombre, es la unidad de
 * referencia de la cadena y no el contenido del paquete.
 */
export function isPlaceholderMeasure(amount: number, unit: BaseUnit, name: string): boolean {
  if (!(amount > 0) || Math.abs(amount - 1) > 0.001) return false;
  if (unit !== "kg" && unit !== "l") return false;
  if (unit === "kg" && (nameSaysPerKilo(name) || nameSaysApproximate(name))) return false;
  const parsed = parsePackSize(name);
  return !(parsed && parsed.unit === unit);
}

/**
 * Regla de packs, en un solo lugar:
 * - "<tamaño> pack x N" (o paquete) es el total (357 g pack x 3 = 357 g). Un "de 119 g" posterior es la unidad.
 *   El punto después de la unidad no corta la regla ("357g. pack x 3" sigue siendo 357 g).
 * - "<volumen> x N" y "<volumen> x Nu" multiplican (710 ml x 4u = 2,84 l).
 * - "<peso> x N unidades", con la palabra dicha, es el peso del paquete (210 g x 6 un = 210 g).
 * - "<tamaño> N U" sin x es el paquete (210 g 4 u = 210 g). No se multiplica si la ficha no confirma el total.
 * - "x N <peso>" es el peso del paquete (x4 220 grs = 220 g). "x N <volumen>" sí multiplica (x6 473 ml).
 * - "x N saquitos/sobres/filtros" no multiplica: son unidades de adentro y el peso de al lado es el total (x25 saquitos, caja 50 g).
 * - "N x <tamaño>" multiplica (6 x 210 g, 6 x 473 ml). "<volumen>xN" también (473mlx6, 710 ml x 4u).
 * - "473 cc 6 unidades" son latas: 6 × 473 cc. El peso con un "x N" separado no: puede ser el total del paquete.
 * - "x N <unidad>" es el tamaño, no un segundo factor ("x 5 lts" = 5 l, no 25 l).
 * - Una xN pegada a una palabra que no es unidad ("Px4", "Fx2") no es un pack: manda el tamaño declarado ("1kg").
 */
export function parsePackSize(text: string): PackSize | null {
  const source = text
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/ud\./g, "ud")
    .replace(/cm³/g, "cm3");
  const length = parseLength(source);
  if (length) return length;
  const multiA = source.match(
    new RegExp(String.raw`(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*(${UNIT_ALT})\b`, "i"),
  );
  if (multiA) {
    const count = parseNumber(multiA[1]);
    const each = parseNumber(multiA[2]);
    const base = toBase(each, multiA[3]);
    if (base && count > 0) return { amount: base.amount * count, unit: base.unit };
  }
  const total = packTotal(source);
  if (total) return total;
  const grid = parsePaperGrid(source);
  if (grid) return grid;
  // "473mlx6" y "710 ml x 4u" son N envases. "210 grs x 6 un" es el peso del paquete.
  const multiB = source.match(
    new RegExp(String.raw`(\d+(?:[.,]\d+)?)\s*(${UNIT_ALT})\s*[x×]\s*(\d+(?:[.,]\d+)?)`, "i"),
  );
  if (multiB && multiB.index != null) {
    const each = parseNumber(multiB[1]);
    const count = parseNumber(multiB[3]);
    const base = toBase(each, multiB[2]);
    if (base && count > 0) {
      const after = multiB.index + multiB[0].length;
      const piecesInside = pieceAfter(source, after) || innerAfter(source, after);
      // El volumen seguido de "x Nu" es el tamaño de cada envase. El peso seguido de
      // "unidades", o de saquitos/sobres/filtros, ya es el paquete.
      if (piecesInside && base.unit !== "l") return base;
      if (count >= 2 && count <= 48) return { amount: base.amount * count, unit: base.unit };
      return base;
    }
  }
  // "473 CC 6 Unidades": cada lata por el conteo. El peso no usa esta forma.
  const cans = source.match(
    /(\d+(?:[.,]\d+)?)\s*(ml|cc|cm3)\s+(\d+)\s*(?:unidades|unidad|latas|lata|botellas|botella)\b/i,
  );
  if (cans) {
    const each = toBase(parseNumber(cans[1]), cans[2]);
    const count = Number(cans[3]);
    if (each?.unit === "l" && count >= 2 && count <= 48) return { amount: each.amount * count, unit: each.unit };
  }
  const matches = [...source.matchAll(SINGLE)];
  if (matches.length > 0) {
    const last = matches[matches.length - 1];
    const quantity = parseNumber(last[1]);
    const base = toBase(quantity, last[2]);
    if (base) {
      const times = packMultiplier(source) ?? (/\bsix\s*pack\b/.test(source) ? 6 : undefined);
      if (times) {
        // Un "x3" suelto junto a un peso queda en el peso dicho. El volumen (x6 473 ml) sí multiplica.
        if (base.unit === "kg") return base;
        return { amount: base.amount * times, unit: base.unit };
      }
      return base;
    }
  }
  const fraction = source.match(/(\d+)\s*\/\s*(\d+)\s*k\b/);
  if (fraction) {
    const amount = Number(fraction[1]) / Number(fraction[2]);
    if (amount > 0) return { amount, unit: "kg" };
  }
  // "1k" es un kilo. "1kg" ya lo tomó la unidad larga: entre k y g no hay borde de palabra.
  const shortKilo = source.match(/(?:^|[^a-z0-9])(\d+(?:[.,]\d+)?)\s*k\b/);
  if (shortKilo) return { amount: parseNumber(shortKilo[1]), unit: "kg" };
  if (nameSaysPerKilo(source)) return { amount: 1, unit: "kg" };
  return parsePaperGrid(source) ?? parseCount(source);
}

/** "Aprox 200 Grs" es un corte. El precio de góndola ya es por kilo. */
export function nameSaysApproximate(name: string): boolean {
  return /\baprox\b|\baproximad/i.test(name);
}

export function unitPricePerKilo(price: number, specSource: string): UnitPrice | undefined {
  const unit = unitPriceFromFactor(1, "kg", price);
  if (!unit) return undefined;
  return { ...unit, confidence: "inferred", specSource };
}

export function unitPriceFromPack(text: string, price: number): UnitPrice | undefined {
  const parsed = parsePackSize(text);
  if (!parsed) return undefined;
  return pack(parsed, price) ?? undefined;
}

export function unitPriceFromFactor(
  factorRaw: string | number | undefined,
  unitRaw: string | undefined,
  price: number,
): UnitPrice | undefined {
  if (factorRaw == null || !unitRaw) return undefined;
  const factor = Number(String(factorRaw).trim().replace(",", "."));
  const base = toBase(factor, unitRaw.trim());
  if (!base) return undefined;
  return pack(base, price) ?? undefined;
}

function isUnstatedTenth(unit: UnitPrice): boolean {
  return unit.unit === "kg" && Math.abs(unit.amount - 0.1) < 0.001;
}

function statesTenth(name: string): boolean {
  return /0[.,]1\s*k(?:g|ilo)s?\b/.test(name) || /100\s*(?:g|gr|grs|gramos)\b/.test(name);
}

function plausible(unit: UnitPrice | null): UnitPrice | undefined {
  if (!unit) return undefined;
  const cap = unit.unit === "m" ? 2000 : 100;
  if (unit.amount < 0.001 || unit.amount > cap) return undefined;
  if (unit.pricePerUnit <= 0) return undefined;
  return unit;
}

/**
 * El nombre a veces trae los metros de un rollo (80 m) y el gramaje el total del paquete (320 m).
 * Si uno es múltiplo del otro, el total es rollos × metros por rollo.
 */
export function combineUnitPrices(
  fromName: UnitPrice | undefined,
  fromCatalog: UnitPrice | undefined,
  price: number,
): UnitPrice | undefined {
  if (fromName?.unit === "m" && fromCatalog?.unit === "m") {
    if (fromCatalog.amount <= 1 && fromName.amount > 1) return fromName;
    if (
      fromName.rolls &&
      fromName.metersPerRoll &&
      Math.abs(fromName.amount - fromCatalog.amount) / Math.max(fromCatalog.amount, 1) <= 0.05
    ) {
      return fromName;
    }
    const perRoll = fromName.metersPerRoll ?? (fromName.rolls ? undefined : fromName.amount);
    if (perRoll && fromCatalog.amount > perRoll * 1.5) {
      const rolls = Math.round(fromCatalog.amount / perRoll);
      const total = rolls * perRoll;
      if (rolls >= 2 && rolls <= 80 && Math.abs(total - fromCatalog.amount) / fromCatalog.amount <= 0.05) {
        return pack({ amount: total, unit: "m", rolls, metersPerRoll: perRoll }, price) ?? fromName;
      }
    }
    if (fromName.rolls) return fromName;
    return fromCatalog.amount >= fromName.amount ? fromCatalog : fromName;
  }
  if (fromName?.rolls && fromName.metersPerRoll) return fromName;
  return fromCatalog || fromName;
}

/**
 * ChangoMás guarda el contenido en `factor` (0,3 kg).
 * Carrefour guarda el contenido en `consumo` (273) y la unidad chica (GRM);
 * ahí `factor` es la conversión a kilo (0.001), no el peso del paquete.
 */
export function unitPriceFromGramaje(
  fields: { factor?: string; consumo?: string; unit?: string },
  price: number,
): UnitPrice | undefined {
  const unit = fields.unit?.trim().toLowerCase();
  const consumo = fields.consumo == null ? undefined : Number(String(fields.consumo).trim().replace(",", "."));
  const factor = fields.factor == null ? undefined : Number(String(fields.factor).trim().replace(",", "."));
  const small = unit != null && ["g", "gr", "grs", "grm", "grms", "ml", "mlt", "cc"].includes(unit);
  if (small && consumo != null && consumo > 1) {
    return plausible(unitPriceFromFactor(consumo, unit, price) ?? null);
  }
  if (!small && factor != null && unit) {
    return plausible(unitPriceFromFactor(factor, unit, price) ?? null);
  }
  if (consumo != null && unit && consumo !== 1) {
    return plausible(unitPriceFromFactor(consumo, unit, price) ?? null);
  }
  return undefined;
}

/**
 * "2.25cc" en una gaseosa, con ficha en litros, es 2,25 l. Un volumen
 * diminuto o un precio por litro imposible no se publica.
 */
export function sanePackUnit(input: {
  name: string;
  price: number;
  format?: string;
  unit?: UnitPrice;
}): { unit?: UnitPrice; alert?: string } {
  const name = input.name.toLowerCase();
  const format = (input.format || "").toLowerCase();
  const formatIsLiter = /litro|\blt\b/.test(format);
  const drink = /gaseosa|cola|soda|agua|jugo|cerveza|bebida/.test(name);
  const miswritten = name.match(/(\d+[.,]\d+)\s*(?:cc|ml)\b/);
  let unit = input.unit;
  if (miswritten && (formatIsLiter || drink)) {
    const liters = Number(miswritten[1].replace(",", "."));
    if (liters >= 0.2 && liters <= 8) {
      const fixed = unitPriceFromPack(`${liters} l`, input.price);
      if (fixed) unit = { ...fixed, confidence: "verified", specSource: formatIsLiter ? "coto:product_format" : "nombre" };
    }
  }
  if (!unit) return {};
  if (isUnstatedTenth(unit) && !statesTenth(name)) {
    return {
      alert: "No hay un peso confiable: 0,1 kg no sale del nombre ni de un kilo pesable. No se compara por kilo.",
    };
  }
  const tinyDrink = unit.unit === "l" && unit.amount < 0.05 && (drink || formatIsLiter);
  const absurdLiter = unit.unit === "l" && unit.pricePerUnit > 50000;
  // 1 g de queso a $2.949 no es un gramo: sin otra cadena que confirme, no se publica el $/kg.
  if (unit.unit === "kg" && unit.amount > 0 && unit.amount < 0.005 && input.price > 500) {
    return {
      alert: "Menos de 5 g con un precio alto. No se compara por kilo hasta que otra cadena confirme el tamaño.",
    };
  }
  // 75 g de chocolate a un precio alto sigue siendo ese paquete. 200 g a más de
  // $200.000/kg no se sabe si el precio publicado es por kilo.
  const statedTinyPack = unit.unit === "kg" && unit.amount > 0 && unit.amount < 0.1;
  const absurdMass = unit.unit === "kg" && unit.pricePerUnit > 200000 && !statedTinyPack;
  if (absurdMass) {
    return { alert: "No se puede saber si el precio publicado es por kilo. No se inventa la unidad." };
  }
  if (tinyDrink || absurdLiter) {
    return { alert: "La unidad no cierra (volumen o precio por unidad imposible). No se compara por esa unidad." };
  }
  const times = detachedMassCount(name);
  const stated = times ? parsePackSize(name) : undefined;
  const source = unit.specSource || "";
  const corroborated = /gramaje|precioporund|unitmultiplier|medicion|product_format|consenso/i.test(source);
  if (
    times &&
    !corroborated &&
    stated?.unit === "kg" &&
    unit.unit === "kg" &&
    Math.abs(stated.amount - unit.amount) / Math.max(unit.amount, 0.001) <= 0.08
  ) {
    return {
      unit,
      alert: `El nombre trae un pack x${times} y un peso. Sin una ficha que confirme el total, se toma el peso como el del paquete.`,
    };
  }
  return { unit };
}

export function unitPriceFromFormat(
  format: string | undefined,
  quantity: number | undefined,
  price: number,
): UnitPrice | undefined {
  if (!format || quantity == null || !Number.isFinite(quantity)) return undefined;
  const normalized = format.toLowerCase();
  let unit = "";
  if (normalized.includes("litro") || normalized === "l" || normalized === "lt") unit = "l";
  else if (normalized.includes("kilo") || normalized === "kg") unit = "kg";
  else if (normalized.includes("gram")) unit = "g";
  else if (normalized.includes("ml")) unit = "ml";
  else return undefined;
  const base = toBase(quantity, unit);
  if (!base) return undefined;
  return pack(base, price) ?? undefined;
}
