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

export function normalizeShelfPrices(price: number, listPrice: number): { price: number; listPrice: number } {
  let selling = Number.isFinite(price) ? price : 0;
  let list = Number.isFinite(listPrice) ? listPrice : selling;
  if (selling > 0 && list >= selling * 50) {
    list = list / 100;
  }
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

function pack(amount: number, unit: BaseUnit, price: number): UnitPrice | null {
  if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(price) || price < 0) return null;
  const normalized = roundAmount(amount);
  const pricePerUnit = round2(price / normalized);
  const amountLabel = Number.isInteger(normalized) ? String(normalized) : String(normalized).replace(".", ",");
  return {
    amount: normalized,
    unit,
    pricePerUnit,
    label: `${formatArs(pricePerUnit)}/${unit} (${amountLabel} ${unit})`,
  };
}

function toBase(quantity: number, unitRaw: string): { amount: number; unit: BaseUnit } | null {
  const unit = unitRaw.toLowerCase();
  if (MASS_TO_KG[unit] != null) return { amount: quantity * MASS_TO_KG[unit], unit: "kg" };
  if (VOL_TO_L[unit] != null) return { amount: quantity * VOL_TO_L[unit], unit: "l" };
  return null;
}

function parseNumber(raw: string): number {
  return Number(raw.replace(",", "."));
}

/** Metros del rollo, y si el nombre dice cuántos rollos, el total. */
function parseLength(source: string): { amount: number; unit: BaseUnit } | null {
  const meter = source.match(/(\d+(?:[.,]\d+)?)\s*(metros|mts|metro|mt|m)\b/i);
  if (!meter || meter.index == null) return null;
  const each = parseNumber(meter[1]);
  if (!(each > 0)) return null;
  const before = source.slice(0, meter.index);
  const lead = before.match(/(\d+)\s*[x×]\s*$/) || before.match(/[x×]\s*(\d+)\s*$/);
  const rolls = source.match(/(\d+)\s*(?:unidades|unidad|uni|uds|rollos|rollo)\b/);
  const count = lead ? Number(lead[1]) : rolls ? Number(rolls[1]) : 1;
  if (!(count > 0)) return null;
  return { amount: each * count, unit: "m" };
}

function parseCount(source: string): { amount: number; unit: BaseUnit } | null {
  const rolls = source.match(/(\d+)\s*(?:rollos|rollo|unidades|unidad|uni|uds)\b/);
  if (!rolls) return null;
  const count = Number(rolls[1]);
  if (!(count > 0)) return null;
  return { amount: count, unit: "un" };
}

export function parsePackSize(text: string): { amount: number; unit: BaseUnit } | null {
  const source = text.toLowerCase().replace(/\s+/g, " ");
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
  return parseCount(source);
}

export function unitPriceFromPack(text: string, price: number): UnitPrice | undefined {
  const parsed = parsePackSize(text);
  if (!parsed) return undefined;
  return pack(parsed.amount, parsed.unit, price) ?? undefined;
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
  return pack(base.amount, base.unit, price) ?? undefined;
}

function plausible(unit: UnitPrice | null): UnitPrice | undefined {
  if (!unit) return undefined;
  if (unit.amount < 0.001 || unit.amount > 100) return undefined;
  if (unit.pricePerUnit <= 0) return undefined;
  return unit;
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
  return pack(base.amount, base.unit, price) ?? undefined;
}
