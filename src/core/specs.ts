import { parsePackSize, sanePackUnit, unitPriceFromPack } from "./money.js";
import { preferExplicitName, resolveOfferUnit } from "./offer-unit.js";
import { normalizeQuery } from "./fallback.js";
import type { Product, ProductSpecs, SpecFact, UnitPrice } from "./types.js";

export interface SpecCandidate {
  store: string;
  name: string;
  brand?: string;
  ean?: string;
  sheet: Record<string, string>;
}

const LINE_STOP = new Set([
  "papel",
  "higienico",
  "higien",
  "hoja",
  "simple",
  "doble",
  "triple",
  "unidad",
  "unidades",
  "rollos",
  "rollo",
  "metros",
  "metro",
  "blanco",
  "blanca",
  "pack",
  "paquete",
  "con",
  "para",
  "del",
  "las",
  "los",
  "una",
  "uno",
]);

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function sheetValue(value: unknown): string {
  if (typeof value === "string" || typeof value === "number") return String(value).trim();
  if (!Array.isArray(value)) return "";
  return value
    .map((entry) => (typeof entry === "string" || typeof entry === "number" ? String(entry).trim() : ""))
    .filter(Boolean)
    .join(", ");
}

function putSheet(sheet: Record<string, string>, name: unknown, value: unknown): void {
  const key = String(name || "").trim();
  const text = sheetValue(value);
  if (!key || !text || sheet[key]) return;
  sheet[key] = text;
}

export function specSheetFromVtex(raw: Record<string, unknown>): Record<string, string> {
  const sheet: Record<string, string> = {};
  const properties = Array.isArray(raw.properties) ? raw.properties : [];
  for (const property of properties) {
    const row = asRecord(property);
    putSheet(sheet, row.name, row.values);
  }
  const groups = Array.isArray(raw.specificationGroups) ? raw.specificationGroups : [];
  for (const group of groups) {
    const specs = Array.isArray(asRecord(group).specifications) ? (asRecord(group).specifications as unknown[]) : [];
    for (const spec of specs) {
      const row = asRecord(spec);
      putSheet(sheet, row.name, row.values);
    }
  }
  for (const [key, value] of Object.entries(raw)) {
    if (!/gramaje|unidad de medida|contenido|rollo|metro/i.test(key)) continue;
    if (Array.isArray(value)) putSheet(sheet, key, value);
  }
  return sheet;
}

export function specSheetFromCoto(data: Record<string, unknown>): Record<string, string> {
  const sheet: Record<string, string> = {};
  for (const key of ["product_format", "product_format_quantity", "sku_description", "product_main_description", "product_brand"]) {
    if (data[key] != null && String(data[key]).trim()) sheet[key] = String(data[key]).trim();
  }
  return sheet;
}

export function lineTokens(name: string, brand?: string): string[] {
  const brandTokens = new Set(normalizeQuery(brand || "").split(" ").filter(Boolean));
  return normalizeQuery(name)
    .split(" ")
    .filter((token) => token.length > 3 && !LINE_STOP.has(token) && !/^\d+$/.test(token) && !brandTokens.has(token));
}

export function sameBrandLine(left: { name: string; brand?: string }, right: { name: string; brand?: string }): boolean {
  if (!left.brand || !right.brand) return false;
  if (normalizeQuery(left.brand) !== normalizeQuery(right.brand)) return false;
  const tokens = new Set(lineTokens(left.name, left.brand));
  return lineTokens(right.name, right.brand).some((token) => tokens.has(token));
}

function sheetNumber(sheet: Record<string, string>, key: string): number | undefined {
  const raw = sheet[key];
  if (!raw) return undefined;
  const parsed = Number(raw.replace(",", "."));
  return Number.isFinite(parsed) ? parsed : undefined;
}

interface LooseFact extends SpecFact {
  attribute: "meters" | "rolls" | "metersPerRoll" | "statedMeters" | "kilograms" | "liters";
}

function countIn(text: string | undefined): number | undefined {
  if (!text) return undefined;
  const match = text.match(/(\d+(?:[.,]\d+)?)/);
  if (!match) return undefined;
  const value = Number(match[1].replace(",", "."));
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

function factsFrom(candidate: SpecCandidate): LooseFact[] {
  const facts: LooseFact[] = [];
  const factor = sheetNumber(candidate.sheet, "Gramaje factor de conversión");
  const unit = (candidate.sheet["Gramaje de unidad de medida"] || "").toLowerCase();
  if (factor != null && factor > 1 && /^(m|mt|mts|metro|metros)$/.test(unit)) {
    facts.push({
      attribute: "meters",
      value: factor,
      confidence: "verified",
      specSource: `${candidate.store}:Gramaje factor de conversión`,
    });
  }
  const sheetRolls = countIn(candidate.sheet["Cantidad de rollos por pack"]);
  if (sheetRolls != null && sheetRolls >= 2 && sheetRolls <= 80) {
    facts.push({
      attribute: "rolls",
      value: sheetRolls,
      confidence: "verified",
      specSource: `${candidate.store}:Cantidad de rollos por pack`,
    });
  }
  const sheetEach = countIn(candidate.sheet["Cantidad de metros por rollo"]);
  if (sheetEach != null && sheetEach >= 4 && sheetEach <= 400) {
    facts.push({
      attribute: "metersPerRoll",
      value: sheetEach,
      confidence: "verified",
      specSource: `${candidate.store}:Cantidad de metros por rollo`,
    });
  }
  const medida = candidate.sheet["UnidaddeMedida"];
  const medidaPack = medida ? parsePackSize(medida) : null;
  const parsed = parsePackSize(candidate.name);
  // "10 Ud." no declara peso. "10 Gr" en la ficha repite ese conteo y no es el paquete.
  const countedPieces = parsed?.unit === "un";
  if (medidaPack && (medidaPack.unit === "kg" || medidaPack.unit === "l") && !countedPieces) {
    const named = parsed && (parsed.unit === "kg" || parsed.unit === "l") ? parsed : null;
    const agrees =
      named != null &&
      named.unit === medidaPack.unit &&
      Math.abs(named.amount - medidaPack.amount) / Math.max(medidaPack.amount, 0.001) <= 0.05;
    // "1 Kg" sin un tamaño en el nombre es la unidad de la ficha, no el paquete.
    const bareOne = Math.abs(medidaPack.amount - 1) < 0.001 && !agrees;
    // El nombre ya dice un peso o un volumen distinto. Sin PrecioPorUnd que confirme la ficha, manda el nombre.
    const nameWins =
      named != null &&
      (named.unit !== medidaPack.unit ||
        Math.abs(named.amount - medidaPack.amount) / Math.max(named.amount, medidaPack.amount, 0.001) > 0.05);
    if (!bareOne && !nameWins) {
      facts.push({
        attribute: medidaPack.unit === "kg" ? "kilograms" : "liters",
        value: agrees && named ? named.amount : medidaPack.amount,
        confidence: "verified",
        specSource: `${candidate.store}:UnidaddeMedida`,
      });
    }
  }
  if (!parsed) return facts;
  if (parsed.rolls && parsed.rolls >= 1 && parsed.rolls <= 80) {
    facts.push({ attribute: "rolls", value: parsed.rolls, confidence: "inferred", specSource: `${candidate.store}:nombre` });
  }
  if (parsed.metersPerRoll) {
    facts.push({
      attribute: "metersPerRoll",
      value: parsed.metersPerRoll,
      confidence: "inferred",
      specSource: `${candidate.store}:nombre`,
    });
  } else if (parsed.unit === "m") {
    facts.push({ attribute: "statedMeters", value: parsed.amount, confidence: "inferred", specSource: `${candidate.store}:nombre` });
  }
  if (parsed.unit === "m" && parsed.rolls && parsed.metersPerRoll) {
    facts.push({ attribute: "meters", value: parsed.amount, confidence: "inferred", specSource: `${candidate.store}:nombre` });
  }
  if (parsed.unit === "kg") {
    facts.push({ attribute: "kilograms", value: parsed.amount, confidence: "inferred", specSource: `${candidate.store}:nombre` });
  }
  if (parsed.unit === "l") {
    facts.push({ attribute: "liters", value: parsed.amount, confidence: "inferred", specSource: `${candidate.store}:nombre` });
  }
  return facts;
}

function first(facts: LooseFact[], attribute: LooseFact["attribute"]): LooseFact | undefined {
  const rank = { verified: 2, inferred: 1, unknown: 0 };
  const hits = facts.filter((fact) => fact.attribute === attribute);
  hits.sort((a, b) => rank[b.confidence] - rank[a.confidence]);
  return hits[0];
}

function divides(total: number, each: number): number | undefined {
  if (!(each > 0) || !(total > each * 1.5)) return undefined;
  const rolls = Math.round(total / each);
  if (rolls < 2 || rolls > 80) return undefined;
  if (Math.abs(rolls * each - total) / total > 0.05) return undefined;
  return rolls;
}

/**
 * Resuelve metros y rollos sin inventar un largo por rollo.
 * Orden: ficha propia, mismo EAN en otras cadenas, misma marca y línea.
 * El sitio del fabricante no se consulta: no hay una fuente barata y confiable.
 */
export function resolveSpecs(subject: SpecCandidate, sameEan: SpecCandidate[] = [], brandLine: SpecCandidate[] = []): ProductSpecs {
  const own = factsFrom(subject);
  const ean = sameEan.flatMap(factsFrom);
  const line = brandLine.flatMap(factsFrom);
  const ownRolls = first(own, "rolls");
  const peerRolls = first(ean, "rolls") || first(line, "rolls");
  const peerMeters = first(ean, "meters") || first(line, "meters");
  const rollsMatch = !ownRolls || !peerRolls || ownRolls.value === peerRolls.value;
  const verifiedEach = own.find((fact) => fact.attribute === "metersPerRoll" && fact.confidence === "verified");
  const verifiedRolls = own.find((fact) => fact.attribute === "rolls" && fact.confidence === "verified");
  let meters: SpecFact | undefined = first(own, "meters") || (rollsMatch ? peerMeters : undefined);
  let rolls: SpecFact | undefined = ownRolls || peerRolls;
  if (verifiedEach && verifiedRolls) {
    meters = {
      value: verifiedEach.value * verifiedRolls.value,
      confidence: "verified",
      specSource: `${verifiedEach.specSource}*${verifiedRolls.specSource}`,
    };
    rolls = verifiedRolls;
  }
  // Primero la ficha propia y el derivado de esa ficha. Un par de otra cadena no pisa esa fuente.
  let metersPerRoll: SpecFact | undefined = first(own, "metersPerRoll");
  const stated = first(own, "statedMeters");

  if (meters && stated) {
    const count = divides(meters.value, stated.value);
    if (count && (!rolls || rolls.value === count)) {
      rolls = rolls || {
        value: count,
        confidence: "inferred",
        specSource: `derivado:${meters.specSource}/${stated.specSource}`,
      };
      metersPerRoll = metersPerRoll || { value: stated.value, confidence: "inferred", specSource: stated.specSource };
    }
  }
  if (meters && rolls && !metersPerRoll) {
    const each = meters.value / rolls.value;
    const whole = Math.round(each);
    if (whole >= 4 && whole <= 400 && Math.abs(each - whole) < 0.05) {
      const bothFromSheet = meters.confidence === "verified" && rolls.confidence === "verified";
      metersPerRoll = {
        value: whole,
        confidence: bothFromSheet ? "verified" : "inferred",
        specSource: bothFromSheet
          ? `${meters.specSource}*${rolls.specSource}`
          : `derivado:${meters.specSource}/${rolls.specSource}`,
      };
    }
  }
  if (!metersPerRoll && rollsMatch) {
    metersPerRoll = first(ean, "metersPerRoll") || first(line, "metersPerRoll");
  }
  if (!meters && metersPerRoll && rolls) {
    const bothFromSheet = metersPerRoll.confidence === "verified" && rolls.confidence === "verified";
    meters = {
      value: metersPerRoll.value * rolls.value,
      confidence: bothFromSheet ? "verified" : "inferred",
      specSource: bothFromSheet
        ? `${metersPerRoll.specSource}*${rolls.specSource}`
        : `derivado:${metersPerRoll.specSource}*${rolls.specSource}`,
    };
  }
  if (!meters && stated && !rolls) {
    meters = { value: stated.value, confidence: "inferred", specSource: stated.specSource };
  }

  const kilograms = publish(first(own, "kilograms") || first(ean, "kilograms") || first(line, "kilograms"));
  const liters = publish(first(own, "liters") || first(ean, "liters") || first(line, "liters"));
  return {
    ...(publish(meters) ? { meters: publish(meters) } : {}),
    ...(publish(rolls) ? { rolls: publish(rolls) } : {}),
    ...(publish(metersPerRoll) ? { metersPerRoll: publish(metersPerRoll) } : {}),
    ...(kilograms ? { kilograms } : {}),
    ...(liters ? { liters } : {}),
  };
}

function publish(fact: SpecFact | undefined): SpecFact | undefined {
  if (!fact) return undefined;
  return { value: fact.value, confidence: fact.confidence, specSource: fact.specSource };
}

export function unitFromSpecs(specs: ProductSpecs, price: number): UnitPrice | undefined {
  if (specs.meters && specs.meters.value > 0) {
    const unit = unitPriceFromPack(`${specs.meters.value} metros`, price);
    if (!unit) return undefined;
    const rolls = specs.rolls && specs.rolls.value >= 2 ? specs.rolls.value : undefined;
    const metersPerRoll = specs.metersPerRoll?.value;
    const pricePerRoll = rolls ? Math.round((price / rolls) * 100) / 100 : undefined;
    const rollLabel = rolls && metersPerRoll ? `, ${rolls} × ${metersPerRoll} m` : rolls ? `, ${rolls} rollos` : "";
    const perRollLabel = pricePerRoll != null ? ` · $${pricePerRoll}/rollo` : "";
    return {
      ...unit,
      ...(rolls ? { rolls } : {}),
      ...(metersPerRoll ? { metersPerRoll } : {}),
      ...(pricePerRoll != null ? { pricePerRoll } : {}),
      label: `${unit.label.replace(/\)$/, "")}${rollLabel})${perRollLabel}`,
      confidence: specs.meters.confidence,
      specSource: specs.meters.specSource,
    };
  }
  if (specs.rolls && specs.rolls.value >= 1 && specs.rolls.value <= 80) {
    const rolls = specs.rolls.value;
    const unit = unitPriceFromPack(rolls === 1 ? "1 unidad" : `${rolls} unidades`, price);
    if (!unit) return undefined;
    return {
      ...unit,
      amount: rolls,
      unit: "un",
      rolls,
      pricePerUnit: Math.round((price / rolls) * 100) / 100,
      pricePerRoll: Math.round((price / rolls) * 100) / 100,
      confidence: specs.rolls.confidence,
      specSource: specs.rolls.specSource,
    };
  }
  if (specs.kilograms && specs.kilograms.value > 0) {
    const unit = unitPriceFromPack(`${specs.kilograms.value} kg`, price);
    if (!unit) return undefined;
    return { ...unit, confidence: specs.kilograms.confidence, specSource: specs.kilograms.specSource };
  }
  if (specs.liters && specs.liters.value > 0) {
    const unit = unitPriceFromPack(`${specs.liters.value} l`, price);
    if (!unit) return undefined;
    return { ...unit, confidence: specs.liters.confidence, specSource: specs.liters.specSource };
  }
  return undefined;
}

export function candidateFromProduct(product: Product): SpecCandidate {
  return {
    store: product.store,
    name: product.name,
    brand: product.brand,
    ean: product.ean,
    sheet: product.specSheet || {},
  };
}

const SHELF_UNIT = new Set(["vtex:measurementUnit", "nombre:aprox"]);

export function applySpecs(product: Product, specs: ProductSpecs): Product {
  if (!(product.price != null && product.price > 0)) {
    const rest = { ...product, specs };
    delete rest.unit;
    return rest;
  }
  const peers = unitFromSpecs(specs, product.price);
  const own = product.specs ? unitFromSpecs(product.specs, product.price) : undefined;
  const offer = resolveOfferUnit({
    name: product.name,
    price: product.price,
    sheet: product.specSheet ?? {},
    fromSpecs: own,
  });
  // Metros y rollos pueden venir de otra cadena. El kilo o el litro salen del mismo cálculo que la búsqueda.
  const paper = peers?.unit === "m" || (peers?.unit === "un" && (peers.rolls ?? 0) >= 1 && !offer.ahead);
  const chosen = paper ? peers : offer.ahead || offer.rest || peers;
  const priced = preferExplicitName(product.name, product.price, chosen);
  if (!priced) return { ...product, specs };
  const sane = sanePackUnit({ name: product.name, price: product.price ?? 0, unit: priced });
  if (!sane.unit) {
    const alerts = [...(product.alerts ?? [])];
    if (sane.alert && !alerts.includes(sane.alert)) alerts.push(sane.alert);
    const rest = { ...product };
    delete rest.unit;
    return { ...rest, specs, ...(alerts.length ? { alerts } : {}) };
  }
  return { ...product, specs, unit: sane.unit };
}

export function resolveProductWithPeers(product: Product, sameEan: Product[], brandLine: Product[]): Product {
  if (!(product.price != null && product.price > 0)) {
    const specs = resolveSpecs(candidateFromProduct(product), sameEan.map(candidateFromProduct), brandLine.map(candidateFromProduct));
    const rest = { ...product, specs };
    delete rest.unit;
    return rest;
  }
  if (product.unit?.specSource && SHELF_UNIT.has(product.unit.specSource)) return product;
  const specs = resolveSpecs(
    candidateFromProduct(product),
    sameEan.map(candidateFromProduct),
    brandLine.map(candidateFromProduct),
  );
  return applySpecs(product, specs);
}

export function enrichComparedProducts(productsByStore: Array<{ products: Product[] }>): void {
  const all = productsByStore.flatMap((result) => result.products);
  for (const result of productsByStore) {
    result.products = result.products.map((product) => {
      const ean = product.ean?.replace(/\D/g, "");
      const sameEan = ean
        ? all.filter((peer) => peer !== product && peer.ean?.replace(/\D/g, "") === ean)
        : [];
      const brandLine = sameEan.length ? [] : all.filter((peer) => peer !== product && sameBrandLine(product, peer));
      return resolveProductWithPeers(product, sameEan, brandLine);
    });
  }
}
