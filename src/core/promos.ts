import { formatArs, parseMoney, round2 } from "./money.js";
import type { Promo, PromoKind } from "./types.js";

export function unwrapBackingFields(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(unwrapBackingFields);
  if (!value || typeof value !== "object") return value;
  const out: Record<string, unknown> = {};
  for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
    const clean = key.replace(/^</, "").replace(/>k__BackingField$/, "");
    out[clean] = unwrapBackingFields(inner);
  }
  return out;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function num(value: unknown): number | undefined {
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** Banners de campaña: no cambian el precio de este SKU. */
export function isBannerPromo(label: string): boolean {
  return /hasta\s+\d|hasta\s+2d|cyber|hot\s*sale|black\s*(friday|week)|monday|exclusivo\s*online/i.test(label);
}

function nxmDeal(label: string): { take: number; pay: number } | null {
  const match = label.match(/(?:^|[^\d])(\d+)\s*x\s*(\d+)(?!\d)/i);
  if (!match) return null;
  const take = Number(match[1]);
  const pay = Number(match[2]);
  if (!(take > pay && pay >= 1 && take <= 12)) return null;
  return { take, pay };
}

function shortLabel(label: string): string {
  const deal = nxmDeal(label);
  if (deal) return `${deal.take}x${deal.pay}`;
  const second = label.match(/2d[oa](?:\s*unidad)?\s*al\s*(\d+(?:[.,]\d+)?)\s*%/i);
  if (second && !/hasta/i.test(label)) return `2da al ${second[1].replace(",", ".")}%`;
  return label.trim();
}

interface QuantityRule {
  minimumQuantity: number;
  /** Fracción del precio regular que queda como precio unitario. */
  factor: number;
  percentOff: number;
}

/**
 * "2da al 70%" en la góndola argentina es 70% de descuento en la segunda unidad
 * (se paga el 30% de esa unidad). Llevando 2, el unitario queda en 65%.
 */
export function secondUnitDiscount(discountPercent: number): { factor: number; percentOff: number } | null {
  if (!(discountPercent > 0 && discountPercent <= 100)) return null;
  const secondPays = 1 - discountPercent / 100;
  const factor = (1 + secondPays) / 2;
  return { factor, percentOff: round2((1 - factor) * 100) };
}

function quantityRule(label: string): QuantityRule | null {
  if (isBannerPromo(label)) return null;
  const deal = nxmDeal(label);
  if (deal) {
    const factor = deal.pay / deal.take;
    return { minimumQuantity: deal.take, factor, percentOff: round2((1 - factor) * 100) };
  }
  const second = label.match(/2d[oa](?:\s*unidad)?\s*al\s*(\d+(?:[.,]\d+)?)\s*%/i);
  if (second) {
    const discount = secondUnitDiscount(Number(second[1].replace(",", ".")));
    if (!discount) return null;
    return { minimumQuantity: 2, ...discount };
  }
  return null;
}

function fixedUnitPrice(
  label: string,
  params: Array<{ name: string; value: string }>,
): { price: number; minimumQuantity?: number } | null {
  const qtyMatch = label.match(/llevando\s*(\d+)/i);
  const minimumQuantity = qtyMatch ? Number(qtyMatch[1]) : undefined;
  const labeled = label.match(/\$\s*(\d[\d.]*(?:,\d{1,2})?)\s*(?:c\/u|cada|por\s*unidad)/i);
  if (labeled) {
    const price = parseMoney(labeled[1]);
    if (price != null && price > 0) return { price, ...(minimumQuantity ? { minimumQuantity } : {}) };
  }
  const max = params.find((param) => /maximumunitpricediscount/i.test(param.name));
  if (!max) return null;
  let value = Number(max.value);
  if (!Number.isFinite(value) || value <= 0) return null;
  // VTEX manda el tope en centavos: 189900 = $1899.
  if (value >= 1000 && value % 100 === 0) value = round2(value / 100);
  return { price: value, ...(minimumQuantity ? { minimumQuantity } : {}) };
}

export function promoFromVtexTeaser(raw: unknown): Promo | null {
  const teaser = asRecord(unwrapBackingFields(raw));
  const original = String(teaser.Name || teaser.name || "").trim();
  if (!original) return null;
  const conditions = asRecord(teaser.Conditions || teaser.conditions);
  const effects = asRecord(teaser.Effects || teaser.effects);
  const minimumQuantity = num(conditions.MinimumQuantity ?? conditions.minimumQuantity);
  const params = [
    ...asArray(conditions.Parameters || conditions.parameters),
    ...asArray(effects.Parameters || effects.parameters),
  ].map((entry) => {
    const row = asRecord(entry);
    return {
      name: String(row.Name || row.name || ""),
      value: String(row.Value || row.value || ""),
    };
  });
  const percent = params.find((param) => /percent/i.test(param.name));
  const effectPercent = percent ? num(percent.value) : undefined;
  const hasBins = params.some((param) => /bin|restriction/i.test(param.name));
  const banner = isBannerPromo(original);
  const fixed = banner ? null : fixedUnitPrice(original, params);
  if (fixed) {
    const qty = fixed.minimumQuantity ?? (minimumQuantity && minimumQuantity > 1 ? minimumQuantity : undefined);
    return {
      label: original.replace(/\s+/g, " ").trim(),
      kind: "quantity",
      description: `${original.trim()} · precio fijo por unidad`,
      ...(qty ? { minimumQuantity: qty } : {}),
      promoPrice: fixed.price,
      effectiveUnitPrice: fixed.price,
      affectsPrice: true,
    };
  }
  const paymentish = !banner && (hasBins || /tarjeta|banco|visa|master|amex|naranja|cabal/i.test(original));
  const rule = quantityRule(original);
  const quantityish = rule != null || (!banner && minimumQuantity != null && minimumQuantity >= 2 && /2\s*x|2da|2do|llevando/i.test(original));
  const label = shortLabel(original);
  const kind: PromoKind = paymentish ? "payment" : quantityish ? "quantity" : effectPercent != null && !banner ? "price" : "other";
  const percentOff = rule?.percentOff ?? (paymentish || kind === "price" ? effectPercent : undefined);
  const affectsPrice = !banner && !paymentish && (rule != null || (kind === "price" && effectPercent != null));
  const bits = [original === label ? label : original];
  if (rule && /2d[oa]/i.test(original)) {
    const discount = original.match(/(\d+(?:[.,]\d+)?)\s*%/);
    bits.push(
      discount
        ? `${discount[1]}% de descuento en la 2.ª unidad. Unitario efectivo ${round2(rule.factor * 100)}% llevando ${rule.minimumQuantity}`
        : `unitario efectivo ${round2(rule.factor * 100)}% del precio llevando ${rule.minimumQuantity}`,
    );
  } else if (rule) {
    bits.push(`unitario efectivo ${round2(rule.factor * 100)}% del precio llevando ${rule.minimumQuantity}`);
  } else if (minimumQuantity && minimumQuantity > 1) {
    bits.push(`mínimo ${minimumQuantity} u.`);
  }
  if (paymentish) bits.push("se aplica con el medio de pago, no en el precio de góndola");
  if (banner) bits.push("informativa: no cambia el precio de este producto");
  return {
    label,
    kind,
    description: bits.join(" · "),
    ...((rule?.minimumQuantity ?? (minimumQuantity && minimumQuantity > 1 ? minimumQuantity : undefined))
      ? { minimumQuantity: rule?.minimumQuantity ?? minimumQuantity }
      : {}),
    ...(percentOff != null ? { percentOff } : {}),
    affectsPrice,
  };
}

function clusterLabels(clusters: unknown): string[] {
  if (Array.isArray(clusters)) {
    return clusters
      .map((entry) => {
        if (typeof entry === "string") return entry.trim();
        const row = asRecord(entry);
        return String(row.name || row.Name || "").trim();
      })
      .filter(Boolean);
  }
  if (clusters && typeof clusters === "object") {
    return Object.values(clusters as Record<string, unknown>)
      .map((name) => String(name || "").trim())
      .filter(Boolean);
  }
  return [];
}

export function promosFromVtexProduct(offer: Record<string, unknown>, clusters: unknown, shelf?: number): Promo[] {
  const teasers = [
    ...asArray(offer.Teasers || offer.teasers),
    ...asArray(offer.PromotionTeasers || offer.promotionTeasers),
  ];
  const promos: Promo[] = [];
  const seen = new Set<string>();
  for (const teaser of teasers) {
    const promo = promoFromVtexTeaser(teaser);
    if (!promo) continue;
    const key = promo.label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    promos.push(promo);
  }
  const highlights = asArray(offer.DiscountHighLight || offer.discountHighlights);
  for (const highlight of highlights) {
    const row = asRecord(unwrapBackingFields(highlight));
    const label = String(row.Name || row.name || highlight || "").trim();
    if (!label || seen.has(label.toLowerCase())) continue;
    if (!/oferta|dto|descuento|%|2\s*x|promo|cuota|tarjeta|cyber|monday/i.test(label)) continue;
    seen.add(label.toLowerCase());
    const banner = isBannerPromo(label);
    promos.push({
      label: shortLabel(label),
      kind: "other",
      affectsPrice: false,
      ...(banner ? { description: "informativa: no cambia el precio de este producto" } : {}),
    });
  }
  for (const label of clusterLabels(clusters)) {
    const key = shortLabel(label).toLowerCase();
    if (seen.has(key)) continue;
    if (!/oferta|dto|descuento|%|2\s*x|promo|cuota|tarjeta|cyber|monday|hasta/i.test(label)) continue;
    seen.add(key);
    const banner = isBannerPromo(label) || !quantityRule(label);
    promos.push({
      label: shortLabel(label),
      kind: banner ? "other" : "quantity",
      affectsPrice: !banner && quantityRule(label) != null,
      description: banner ? "Banner de la tienda: no cambia el precio de este producto" : "Cluster de la tienda",
    });
  }
  const priced = shelf != null && shelf > 0 ? annotatePromos(promos, shelf) : promos;
  if (shelf == null) return priced;
  return priced;
}

export function implicitPricePromo(price: number, listPrice: number): Promo | null {
  if (!(price > 0) || !(listPrice > price + 0.009)) return null;
  const percentOff = round2((1 - price / listPrice) * 100);
  if (percentOff < 0.5) return null;
  return {
    label: `Precio rebajado ${percentOff}%`,
    kind: "precio_rebajado",
    percentOff,
    promoPrice: round2(price),
    regularPrice: round2(listPrice),
    affectsPrice: true,
    effectiveUnitPrice: round2(price),
    description: `El precio de venta ya incluye ${percentOff}% sobre la lista de ${formatArs(listPrice)}.`,
  };
}

export function withImplicitPromo(promos: Promo[], price: number, listPrice: number): Promo[] {
  if (promos.some((promo) => promo.kind === "precio_rebajado")) return promos;
  const implicit = implicitPricePromo(price, listPrice);
  if (!implicit) return promos;
  const explained = promos.some((promo) => {
    if (promo.affectsPrice === false || promo.kind !== "price" || promo.percentOff == null) return false;
    const expected = listPrice * (1 - promo.percentOff / 100);
    return Math.abs(expected - price) / listPrice < 0.02;
  });
  if (explained) return promos;
  return [...promos, implicit];
}

/** Precio unitario de una sola promo. No suma descuentos entre sí. */
export function effectiveUnitPrice(shelf: number, promo: Promo): number | undefined {
  if (!(shelf > 0) || promo.affectsPrice === false) return undefined;
  if (promo.kind === "precio_rebajado" || promo.kind === "payment" || promo.kind === "other") return undefined;
  if (promo.effectiveUnitPrice != null && promo.effectiveUnitPrice > 0 && promo.effectiveUnitPrice <= shelf) {
    return promo.effectiveUnitPrice;
  }
  const rule = quantityRule(`${promo.label} ${promo.description || ""}`);
  if (rule) return round2(shelf * rule.factor);
  if (promo.promoPrice != null && promo.promoPrice > 0 && promo.promoPrice < shelf) return round2(promo.promoPrice);
  if (promo.kind === "price" && promo.percentOff != null && promo.percentOff > 0 && promo.percentOff < 100) {
    return round2(shelf * (1 - promo.percentOff / 100));
  }
  return undefined;
}

export function annotatePromos(promos: Promo[], shelf: number): Promo[] {
  return promos.map((promo) => {
    const effective = effectiveUnitPrice(shelf, promo);
    if (effective == null) return promo;
    return { ...promo, effectiveUnitPrice: effective, ...(promo.promoPrice == null ? { promoPrice: effective } : {}) };
  });
}

export function bestEffectivePrice(shelf: number, promos: Promo[]): number {
  let best = shelf;
  for (const promo of promos) {
    const candidate = promo.effectiveUnitPrice ?? effectiveUnitPrice(shelf, promo);
    if (promo.affectsPrice === false) continue;
    if (promo.kind === "precio_rebajado" || promo.kind === "payment" || promo.kind === "other") continue;
    if (candidate != null && candidate < best) best = candidate;
  }
  return round2(best);
}

interface CotoRule {
  minimumQuantity?: number;
  percentOff: number;
  factor: number;
  kind: PromoKind;
}

function cotoRule(taking: string, discountText: string): CotoRule | null {
  const text = `${taking} ${discountText}`;
  if (/2\s*x\s*1/i.test(text)) return { minimumQuantity: 2, percentOff: 50, factor: 0.5, kind: "quantity" };
  const second = text.match(/2d[oa](?:\s*unidad)?\s*al\s*(\d+(?:[.,]\d+)?)\s*%/i);
  if (second) {
    const discount = secondUnitDiscount(Number(second[1].replace(",", ".")));
    if (!discount) return null;
    return { minimumQuantity: 2, ...discount, kind: "quantity" };
  }
  const deal = nxmDeal(text);
  if (deal) {
    const factor = deal.pay / deal.take;
    return { minimumQuantity: deal.take, factor, percentOff: round2((1 - factor) * 100), kind: "quantity" };
  }
  const pct = discountText.match(/(\d+(?:[.,]\d+)?)\s*%/);
  if (!pct) return null;
  const off = Number(pct[1].replace(",", "."));
  if (!(off > 0 && off < 100)) return null;
  const qty = Number(taking.match(/(\d+)/)?.[1] || "");
  const minimumQuantity = qty >= 2 ? qty : undefined;
  return {
    ...(minimumQuantity ? { minimumQuantity } : {}),
    percentOff: off,
    factor: 1 - off / 100,
    kind: minimumQuantity ? "quantity" : "price",
  };
}

export function promosFromCoto(data: Record<string, unknown>, shelfPrice?: number): Promo[] {
  const promos: Promo[] = [];
  for (const entry of asArray(data.discounts)) {
    const row = asRecord(entry);
    const taking = String(row.takingText || "").trim();
    const discountText = String(row.discountText || "").trim();
    const label = [taking, discountText].filter(Boolean).join(" · ") || "Promoción";
    const catalogPrice = parseMoney(row.discountPrice);
    const regularPrice = parseMoney(row.regularPriceText) ?? parseMoney(row.regularPrice) ?? shelfPrice;
    const rule = cotoRule(taking, discountText);
    let promoPrice = catalogPrice;
    let percentOff = rule?.percentOff;
    if (rule && regularPrice != null && regularPrice > 0) {
      const computed = round2(regularPrice * rule.factor);
      const catalogAgrees = catalogPrice != null && Math.abs(catalogPrice - computed) / regularPrice <= 0.01;
      promoPrice = catalogAgrees ? catalogPrice : computed;
      percentOff = rule.percentOff;
    }
    const minimumQuantity = rule?.minimumQuantity ?? Number(taking.match(/(\d+)/)?.[1] || "");
    promos.push({
      label,
      kind: rule?.kind ?? (/2\s*x|llevando|2da|segunda/i.test(`${taking} ${discountText}`) ? "quantity" : "price"),
      description: [row.comments, row.regularPriceText].filter(Boolean).map(String).join(" · ") || undefined,
      ...(minimumQuantity >= 2 ? { minimumQuantity } : {}),
      ...(percentOff != null ? { percentOff } : {}),
      ...(promoPrice != null ? { promoPrice, effectiveUnitPrice: promoPrice } : {}),
      ...(regularPrice != null ? { regularPrice } : {}),
      affectsPrice: true,
    });
  }
  for (const entry of asArray(data.discounts_payment_methods)) {
    const row = asRecord(entry);
    const file = String(row.imagenDescuento || "")
      .split("/")
      .pop()
      ?.replace(/\.(png|jpe?g|webp)$/i, "")
      .replace(/[-_]+/g, " ")
      .trim();
    const cuota = row.precioCuota ? `cuota ${row.precioCuota}` : "";
    const cuotas = row.cantidadCuotas ? `x ${row.cantidadCuotas}` : "";
    promos.push({
      label: file || "Descuento con medio de pago",
      kind: "payment",
      affectsPrice: false,
      description: [cuota, cuotas, row.comentarios].filter(Boolean).join(" ").trim() || undefined,
    });
  }
  return promos;
}
