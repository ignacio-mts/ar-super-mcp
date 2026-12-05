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

export function normalizeShelfPrices(price: number, listPrice: number): { price: number; listPrice: number } {
  let selling = Number.isFinite(price) ? price : 0;
  let list = Number.isFinite(listPrice) ? listPrice : selling;
  if (selling > 0) list = pesosFromMaybeCents(list, selling);
  if (!Number.isFinite(list) || list <= 0) list = selling;
  if (list < selling) list = selling;
  return { price: round2(selling), listPrice: round2(list) };
}

export function fromCents(value: number): number {
  return round2(value / 100);
}

function roundAmount(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export interface PackSize {
  amount: number;
  unit: BaseUnit;
  rolls?: number;
  metersPerRoll?: number;
}

function pack(size: PackSize, price: number): UnitPrice | null {
  const { amount, unit } = size;
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(price) || price < 0) return null;
  const normalized = roundAmount(amount);
  const pricePerUnit = round2(price / normalized);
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

function parseCount(source: string): PackSize | null {
  const rolls = rollCount(source);
  if (rolls && rolls >= 1) return { amount: rolls, unit: "un", rolls };
  const bare = source.match(/(\d+)\s*[x×](?!\s*\d)\b/);
  if (!bare) return null;
  const count = Number(bare[1]);
  if (!(count >= 2 && count <= 48)) return null;
  return { amount: count, unit: "un", rolls: count };
}

export function parsePackSize(text: string): PackSize | null {
  const source = text.toLowerCase().replace(/\s+/g, " ").replace(/ud\./g, "ud");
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
  const grid = parsePaperGrid(source);
  if (grid) return grid;
  const multiB = source.match(
    new RegExp(String.raw`(\d+(?:[.,]\d+)?)\s*(${UNIT_ALT})\s*[x×]\s*(\d+(?:[.,]\d+)?)`, "i"),
  );
  if (multiB) {
    const each = parseNumber(multiB[1]);
    const count = parseNumber(multiB[3]);
    const base = toBase(each, multiB[2]);
    if (base && count > 0) return { amount: base.amount * count, unit: base.unit };
  }
  const matches = [...source.matchAll(SINGLE)];
  if (matches.length > 0) {
    const last = matches[matches.length - 1];
    const quantity = parseNumber(last[1]);
    const base = toBase(quantity, last[2]);
    if (base) return base;
  }
  return parsePaperGrid(source) ?? parseCount(source);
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
