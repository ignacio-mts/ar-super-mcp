import { readDataJson } from "./data-file.js";
import { normalizePostal } from "./money.js";
import type { Product } from "./types.js";

export interface CoverageGap {
  chain: string;
  postalCode: string;
  fallbackPostalCodes: string[];
  reason: string;
}

interface CoverageFile {
  checkedOn: string;
  method: string;
  gaps: CoverageGap[];
}

let cached: CoverageFile | undefined;

export function loadCoverageFile(): CoverageFile {
  if (!cached) cached = readDataJson<CoverageFile>("coverage-fallbacks.json");
  return cached;
}

export function coverageTableEnabled(): boolean {
  return process.env.AR_SUPER_DISABLE_COVERAGE_FALLBACK !== "1";
}

export function usableShelf(products: Product[]): boolean {
  return products.some((product) => product.available && product.price != null && product.price > 0);
}

export interface CoverageDecisionInput {
  chain: string;
  postalCode: string;
  usable: boolean;
  /** undefined usa la tabla. [] no reintenta. Una lista reemplaza la tabla. */
  override?: string[];
  tableEnabled: boolean;
  gaps: CoverageGap[];
}

export interface CoverageDecision {
  fallbacks: string[];
  reason: string;
}

export function gapFor(chain: string, postalCode: string, gaps: CoverageGap[]): CoverageGap | undefined {
  const postal = normalizePostal(postalCode);
  return gaps.find((gap) => gap.chain === chain && gap.postalCode === postal);
}

/**
 * Decide si hay que buscar de nuevo en otro CP.
 * Un hueco verificado se reintenta aunque la primera búsqueda tenga precios:
 * en 1722 ChangoMás devuelve otros rubros que sí llegan.
 * Una lista del caller reemplaza la tabla y solo pisa un resultado con precio
 * cuando ese CP está en la tabla.
 */
export function decideCoverage(input: CoverageDecisionInput): CoverageDecision | null {
  const requested = normalizePostal(input.postalCode);
  const gap = gapFor(input.chain, requested, input.gaps);
  const fromOverride = input.override != null;
  const fallbacks = (fromOverride ? input.override || [] : input.tableEnabled && gap ? gap.fallbackPostalCodes : [])
    .map((postal) => normalizePostal(postal))
    .filter((postal, index, all) => postal !== requested && all.indexOf(postal) === index);
  if (!fallbacks.length) return null;
  if (fromOverride && input.usable && !(input.tableEnabled && gap)) return null;
  if (!fromOverride && !gap) return null;
  const reason = gap?.reason || `El CP ${requested} no tiene productos disponibles con precio.`;
  return { fallbacks, reason };
}

export function emptyShelfWarning(postalCode: string): string {
  return `Ningún resultado está disponible con precio para el CP ${postalCode}. El sitio respondió: no es un error de red.`;
}
