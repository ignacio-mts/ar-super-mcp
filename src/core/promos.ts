import { parseMoney } from "./money.js";
import type { Promo } from "./types.js";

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

export function promoFromVtexTeaser(raw: unknown): Promo | null {
  const teaser = asRecord(unwrapBackingFields(raw));
  const label = String(teaser.Name || teaser.name || "").trim();
  if (!label) return null;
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
  const percentOff = percent ? num(percent.value) : undefined;
  const hasBins = params.some((param) => /bin|restriction/i.test(param.name));
  const paymentish = hasBins || /tarjeta|banco|visa|master|amex|naranja|cabal/i.test(label);
  const quantityish =
    (minimumQuantity != null && minimumQuantity >= 2) ||
    /2\s*x\s*1|2da|segunda|llevando|nxm/i.test(label);
  const kind = paymentish ? "payment" : quantityish ? "quantity" : percentOff ? "price" : "other";
  const bits = [label];
  if (minimumQuantity && minimumQuantity > 1) bits.push(`mínimo ${minimumQuantity} u.`);
  if (percentOff != null) bits.push(`${percentOff}%`);
  if (paymentish) bits.push("se aplica con el medio de pago, no en el precio de góndola");
  return {
    label,
    kind,
    description: bits.join(" · "),
    ...(minimumQuantity ? { minimumQuantity } : {}),
    ...(percentOff != null ? { percentOff } : {}),
  };
}

export function promosFromVtexProduct(offer: Record<string, unknown>, clusters: unknown): Promo[] {
  const teasers = [
    ...asArray(offer.Teasers || offer.teasers),
    ...asArray(offer.PromotionTeasers || offer.promotionTeasers),
  ];
  const promos: Promo[] = [];
  const seen = new Set<string>();
  for (const teaser of teasers) {
    const promo = promoFromVtexTeaser(teaser);
    if (!promo || seen.has(promo.label)) continue;
    seen.add(promo.label);
    promos.push(promo);
  }
  const highlights = asArray(offer.DiscountHighLight || offer.discountHighlights);
  for (const highlight of highlights) {
    const row = asRecord(unwrapBackingFields(highlight));
    const label = String(row.Name || row.name || highlight || "").trim();
    if (!label || seen.has(label)) continue;
    if (!/oferta|dto|descuento|%|2\s*x|promo|cuota|tarjeta/i.test(label)) continue;
    seen.add(label);
    promos.push({ label, kind: "other" });
  }
  if (clusters && typeof clusters === "object") {
    for (const name of Object.values(clusters as Record<string, unknown>)) {
      const label = String(name || "").trim();
      if (!label || seen.has(label)) continue;
      if (!/oferta|dto|descuento|%|2\s*x|promo|cuota|tarjeta/i.test(label)) continue;
      seen.add(label);
      promos.push({ label, kind: "other", description: "Cluster de la tienda" });
    }
  }
  return promos;
}

export function promosFromCoto(data: Record<string, unknown>): Promo[] {
  const promos: Promo[] = [];
  for (const entry of asArray(data.discounts)) {
    const row = asRecord(entry);
    const taking = String(row.takingText || "").trim();
    const discountText = String(row.discountText || "").trim();
    const label = [taking, discountText].filter(Boolean).join(" · ") || "Promoción";
    const promoPrice = parseMoney(row.discountPrice);
    const regularPrice = parseMoney(row.regularPriceText) ?? parseMoney(row.regularPrice);
    const minimumQuantity = taking.match(/(\d+)/)?.[1];
    const quantityish = /2\s*x|llevando|2da|segunda/i.test(`${taking} ${discountText}`);
    promos.push({
      label,
      kind: quantityish ? "quantity" : "price",
      description: [row.comments, row.regularPriceText].filter(Boolean).map(String).join(" · ") || undefined,
      ...(minimumQuantity ? { minimumQuantity: Number(minimumQuantity) } : {}),
      ...(promoPrice != null ? { promoPrice } : {}),
      ...(regularPrice != null ? { regularPrice } : {}),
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
      description: [cuota, cuotas, row.comentarios].filter(Boolean).join(" ").trim() || undefined,
    });
  }
  return promos;
}
