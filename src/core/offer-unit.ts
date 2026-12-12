import {
  countTimesMass,
  detachedMassCount,
  nameIsLiquid,
  parsePackSize,
  pieceCountBesideSize,
  unitPriceFromFactor,
  unitPriceFromGramaje,
  unitPriceFromPack,
} from "./money.js";
import type { UnitPrice } from "./types.js";

/**
 * 3 × 324 g es 0,972 kg. Un 1 kg de ficha no es ese total: es la unidad
 * genérica de la cadena. Hace falta que el número cierre, no que se parezca.
 */
export function equalsPackTotal(sheet: number, stated: number, times: number): boolean {
  const total = stated * times;
  if (!(times >= 2) || !(total > 0) || !(sheet > 0)) return false;
  if (Math.abs(sheet - 1) <= 0.001 && Math.abs(total - 1) > 0.02) return false;
  return Math.abs(sheet - total) / total <= 0.02;
}

function near(left: number, right: number): boolean {
  const scale = Math.max(left, right, 0.001);
  return Math.abs(left - right) / scale <= 0.08;
}

function readSheet(sheet: Record<string, string>, key: string): string | undefined {
  if (sheet[key]) return sheet[key];
  const hit = Object.entries(sheet).find(([name]) => name.toLowerCase() === key.toLowerCase());
  return hit?.[1];
}

function sheetMoney(raw: string | undefined): number | undefined {
  const text = raw?.trim() || "";
  if (!text) return undefined;
  if (/,\d{1,2}$/.test(text)) {
    const value = Number(text.replace(/\./g, "").replace(",", "."));
    return Number.isFinite(value) && value > 0 ? value : undefined;
  }
  const plain = Number(text.replace(/,/g, ""));
  return Number.isFinite(plain) && plain > 0 ? plain : undefined;
}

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
  return { ...fromGramaje, confidence: "verified", specSource: fromGramaje.specSource || "vtex:gramaje" };
}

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

/** "Pack X3 … 324 g": el gramaje o PrecioPorUnd igual a 3 × 324 g confirma el total. 1 kg no. */
function corroborateDetachedPack(
  name: string,
  price: number,
  sheet: Record<string, string>,
  fromGramaje: UnitPrice | undefined,
): UnitPrice | undefined {
  const times = detachedMassCount(name);
  const named = parsePackSize(name);
  if (!times || !named || named.unit !== "kg" || !(price > 0)) return undefined;
  if (fromGramaje?.unit === "kg" && equalsPackTotal(fromGramaje.amount, named.amount, times)) {
    return { ...fromGramaje, confidence: "verified", specSource: fromGramaje.specSource || "vtex:gramaje" };
  }
  const perUnit = sheetMoney(readSheet(sheet, "PrecioPorUnd"));
  if (!perUnit || !equalsPackTotal(price / perUnit, named.amount, times)) return undefined;
  const unit = unitPriceFromFactor(named.amount * times, "kg", price);
  if (!unit) return undefined;
  return { ...unit, confidence: "verified", specSource: "vtex:PrecioPorUnd" };
}

function corroborateFormat(name: string, price: number, sheet: Record<string, string>): UnitPrice | undefined {
  const format = readSheet(sheet, "product_format");
  const quantity = readSheet(sheet, "product_format_quantity");
  if (!format || quantity == null) return undefined;
  const times = detachedMassCount(name);
  const named = parsePackSize(name);
  if (!times || !named || named.unit !== "kg") return undefined;
  const parsed = Number(String(quantity).replace(",", "."));
  if (!Number.isFinite(parsed)) return undefined;
  const normalized = format.toLowerCase();
  let unit = "";
  if (normalized.includes("kilo") || normalized === "kg") unit = "kg";
  else if (normalized.includes("gram")) unit = "g";
  else return undefined;
  const base = unit === "kg" ? parsed : unit === "g" ? parsed / 1000 : 0;
  if (!equalsPackTotal(base, named.amount, times)) return undefined;
  const priced = unitPriceFromFactor(base, "kg", price);
  if (!priced) return undefined;
  return { ...priced, confidence: "verified", specSource: "coto:product_format" };
}

function unitFromCorroboratedSheet(
  name: string,
  price: number,
  sheet: Record<string, string>,
  fromGramaje: UnitPrice | undefined,
): UnitPrice | undefined {
  const named = parsePackSize(name);
  if (!named || (named.unit !== "kg" && named.unit !== "l") || !(price > 0)) return undefined;
  const perUnit = sheetMoney(readSheet(sheet, "PrecioPorUnd"));
  if (!perUnit) return undefined;
  const ratio = price / perUnit;
  const medida = parsePackSize(readSheet(sheet, "UnidaddeMedida") || "");
  const candidates: Array<{ amount: number; unit: "kg" | "l" }> = [];
  if (medida && (medida.unit === "kg" || medida.unit === "l")) candidates.push({ amount: medida.amount, unit: medida.unit });
  if (fromGramaje && (fromGramaje.unit === "kg" || fromGramaje.unit === "l")) {
    candidates.push({ amount: fromGramaje.amount, unit: fromGramaje.unit });
  }
  for (const candidate of candidates) {
    if (Math.abs(candidate.amount - 1) <= 0.05) continue;
    const agrees =
      candidate.unit === named.unit &&
      Math.abs(candidate.amount - named.amount) / Math.max(named.amount, 0.001) <= 0.08;
    if (agrees) continue;
    if (named.unit === "l" && candidate.unit === "kg" && nameIsLiquid(name)) continue;
    if (!(candidate.amount > 0) || Math.abs(ratio - candidate.amount) / candidate.amount > 0.08) continue;
    const unit = unitPriceFromFactor(candidate.amount, candidate.unit, price);
    if (!unit) continue;
    return { ...unit, confidence: "verified", specSource: "vtex:PrecioPorUnd" };
  }
  return undefined;
}

function unitFromInnerCase(name: string, price: number, sheet: Record<string, string>): UnitPrice | undefined {
  const counted = countTimesMass(name);
  if (!counted || !(price > 0)) return undefined;
  const perUnit = sheetMoney(readSheet(sheet, "PrecioPorUnd"));
  if (!perUnit) return undefined;
  const ratio = price / perUnit;
  const total = counted.count * counted.each;
  if (!(counted.each > 0) || Math.abs(ratio - counted.each) / counted.each > 0.08) return undefined;
  if (Math.abs(ratio - total) / total <= 0.08) return undefined;
  const unit = unitPriceFromFactor(counted.each, "kg", price);
  if (!unit) return undefined;
  return { ...unit, confidence: "verified", specSource: "vtex:PrecioPorUnd" };
}

function unitFromReferencePrice(name: string, price: number, sheet: Record<string, string>): UnitPrice | undefined {
  const medida = readSheet(sheet, "UnidaddeMedida");
  const perRaw = readSheet(sheet, "PrecioPorUnd");
  if (!medida || !perRaw || !(price > 0)) return undefined;
  const parsed = parsePackSize(medida);
  if (!parsed || (parsed.unit !== "kg" && parsed.unit !== "l") || Math.abs(parsed.amount - 1) > 0.05) return undefined;
  const perUnit = sheetMoney(perRaw);
  if (!perUnit) return undefined;
  const ratio = price / perUnit;
  if (!(ratio > 0.05 && ratio < 20)) return undefined;
  const named = parsePackSize(name);
  if (!named || !(named.amount > 0)) return undefined;
  if (Math.abs(named.amount - ratio) / named.amount > 0.08) return undefined;
  if (named.unit === parsed.unit) return undefined;
  if (named.unit === "l" && parsed.unit === "kg" && nameIsLiquid(name)) return undefined;
  const unit = unitPriceFromFactor(ratio, parsed.unit, price);
  if (!unit) return undefined;
  return { ...unit, confidence: "verified", specSource: "vtex:PrecioPorUnd" };
}

export interface OfferUnitInput {
  name: string;
  price: number;
  sheet: Record<string, string>;
  fromSpecs?: UnitPrice;
}

export interface OfferUnit {
  /** Gramaje, PrecioPorUnd o product_format que confirman el paquete. Ganan al pesable. */
  ahead?: UnitPrice;
  /** Referencia, ficha propia o nombre. El pesable puede ubicarse antes. */
  rest?: UnitPrice;
  fromName?: UnitPrice;
  fromGramaje?: UnitPrice;
}

/**
 * El mismo tamaño para la búsqueda y para el compare: gramaje, PrecioPorUnd,
 * product_format y el nombre. El pesable (measurementUnit) lo agrega la cadena.
 */
export function resolveOfferUnit(input: OfferUnitInput): OfferUnit {
  const { name, price, sheet } = input;
  if (!(price > 0)) return {};
  const fromName = unitPriceFromPack(name, price);
  const fromGramaje = unitPriceFromGramaje(
    {
      factor: readSheet(sheet, "Gramaje factor de conversión"),
      consumo: readSheet(sheet, "Gramaje de unidad de consumo"),
      unit: readSheet(sheet, "Gramaje de unidad de medida"),
    },
    price,
  );
  const fromSpecs = input.fromSpecs;
  const corroborated =
    corroboratePieceCount(name, fromName ?? fromSpecs, fromGramaje) ||
    corroborateCountTimesMass(name, fromName ?? fromSpecs, fromGramaje) ||
    corroborateDetachedPack(name, price, sheet, fromGramaje) ||
    corroborateFormat(name, price, sheet);
  const sheetBacked = unitFromCorroboratedSheet(name, price, sheet, fromGramaje);
  const innerCase = unitFromInnerCase(name, price, sheet);
  const fromReference = unitFromReferencePrice(name, price, sheet);
  const ahead = corroborated || innerCase || sheetBacked;
  const rest = fromReference || fromSpecs || fromName;
  return { ahead, rest, fromName, fromGramaje };
}

/**
 * La ficha no pisa un peso o un volumen que el nombre dice, salvo que otra
 * fuente (PrecioPorUnd, o N × el peso) confirme el número de la ficha.
 * El resultado no queda verified.
 */
export function preferExplicitName(name: string, price: number, unit: UnitPrice | undefined): UnitPrice | undefined {
  if (!unit || !(price > 0)) return unit;
  if (/precioporund|consenso|measurementunit|unitmultiplier/i.test(unit.specSource || "")) return unit;
  const named = parsePackSize(name);
  if (!named || (named.unit !== "kg" && named.unit !== "l") || named.unit !== unit.unit) return unit;
  const scale = Math.max(named.amount, unit.amount, 0.001);
  if (Math.abs(named.amount - unit.amount) / scale <= 0.02) return unit;
  const times = detachedMassCount(name) ?? countTimesMass(name)?.count;
  const pieces = named.unit === "kg" ? pieceCountBesideSize(name) : undefined;
  const factor = times ?? pieces;
  if (factor && equalsPackTotal(unit.amount, named.amount, factor)) return unit;
  const source = unit.specSource || "";
  if (!/product_format|unidad\s*de\s*medida|unidadmedida|gramaje/i.test(source)) return unit;
  const next = unitPriceFromPack(name, price);
  if (!next || next.unit !== named.unit) return unit;
  const store = source.includes(":") ? source.split(":")[0] : "";
  return { ...next, confidence: "inferred", specSource: store ? `${store}:nombre` : "nombre" };
}

/** Un pack de masa ("x5 108 g", "20 x 500") puede cerrar en el otro extremo. Una lata de 473 ml, no. */
function massPackExplains(name: string, consensus: number): boolean {
  const counted = countTimesMass(name);
  if (counted) {
    const total = counted.count * counted.each;
    return near(consensus, total) || near(consensus, counted.each);
  }
  const parsed = parsePackSize(name);
  const pieces = pieceCountBesideSize(name);
  if (pieces && parsed?.unit === "kg" && parsed.amount > 0) {
    return near(consensus, parsed.amount * pieces) || near(consensus, parsed.amount);
  }
  const detached = detachedMassCount(name);
  if (detached && parsed?.unit === "kg" && parsed.amount > 0) {
    return near(consensus, parsed.amount * detached) || near(consensus, parsed.amount);
  }
  return false;
}

/** El nombre trae kilos o litros. "6 uni" es un conteo, no un peso. */
export function nameHasExplicitMeasure(name: string): boolean {
  const parsed = parsePackSize(name);
  return parsed?.unit === "kg" || parsed?.unit === "l";
}

/**
 * El consenso solo completa un tamaño que falta, un 1 kg/l de ficha o menos de 5 g.
 * Si el nombre ya dice 473 ml, no se lo reemplaza por el six-pack del mismo EAN.
 * Un conteo suelto (un, uni, unidades, u) no es ese tamaño: la mayoría puede completarlo.
 */
export function explicitSizeBlocksConsensus(name: string, published: number, unit: "kg" | "l", consensus: number): boolean {
  if (!nameHasExplicitMeasure(name)) return false;
  const parsed = parsePackSize(name);
  if (!parsed || parsed.unit !== unit || !(parsed.amount > 0) || !(published > 0)) return false;
  if (!near(parsed.amount, published)) return false;
  if (unit === "kg" && published < 0.005) return false;
  if (massPackExplains(name, consensus)) return false;
  return true;
}

/** El consenso publicó otro número que el que el nombre dice, y no es un pack ambiguo ni menos de 5 g. */
export function consensusOverrodeExplicitName(name: string, amount: number, unit: "kg" | "l"): boolean {
  const parsed = parsePackSize(name);
  if (!parsed || parsed.unit !== unit || !(parsed.amount > 0) || !(amount > 0)) return false;
  if (near(parsed.amount, amount)) return false;
  if (unit === "kg" && parsed.amount < 0.005) return false;
  if (countTimesMass(name) || detachedMassCount(name)) return false;
  if (pieceCountBesideSize(name) && parsed.unit === "kg") return false;
  return true;
}
