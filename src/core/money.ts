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

/** Precio de góndola publicable. Cero o negativo no es un precio: queda null. */
export function publishPrice(price: number): number | null {
  if (!(price > 0) || !Number.isFinite(price)) return null;
  return round2(price);
}

export function priceSpan(prices: Array<number | null | undefined>): { minPrice: number; maxPrice: number } | null {
  const nums = prices.filter((price): price is number => price != null && price > 0);
  if (!nums.length) return null;
  return { minPrice: round2(Math.min(...nums)), maxPrice: round2(Math.max(...nums)) };
}

/** El orderForm de VTEX documenta sellingPrice y value en centavos. */
export function fromCents(value: number): number {
  return round2(value / 100);
}
