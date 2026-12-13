import { readDataJson } from "./data-file.js";
import { normalizePostal } from "./money.js";

export interface CotoPricingStore {
  id: string;
  name: string;
  address?: string;
  zone?: string;
  inOnlineCatalog: boolean;
  note?: string;
}

interface CotoPricingFile {
  checkedOn: string;
  source: string;
  onlineDefault: CotoPricingStore;
  stores: CotoPricingStore[];
  postalHints: Array<{ postalCodes: string[]; branchId: string; note: string }>;
}

let cached: CotoPricingFile | undefined;

export function loadCotoPricing(): CotoPricingFile {
  if (!cached) cached = readDataJson<CotoPricingFile>("coto-pricing-stores.json");
  return cached;
}

export function padCotoStore(storeId: string): string {
  const digits = storeId.replace(/\D/g, "");
  return (digits || storeId).padStart(3, "0");
}

export function cotoStoreFallbacksFromEnv(): string[] {
  return (process.env.COTO_STORE_FALLBACK || "")
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
}

export function cotoMissingStoreWarning(storeId: string): string {
  const file = loadCotoPricing();
  const id = padCotoStore(storeId);
  const known = [file.onlineDefault, ...file.stores].find((store) => padCotoStore(store.id) === id);
  const online = file.stores.filter((store) => store.inOnlineCatalog).map((store) => `${padCotoStore(store.id)} ${store.name}`);
  if (known && !known.inOnlineCatalog) {
    return `La sucursal ${id} (${known.name}${known.address ? `, ${known.address}` : ""}) no tiene fila de precio en el catálogo online de Constructor (revisado ${file.checkedOn}). ${known.note || ""} Sucursales de zona oeste que sí aparecen en ese catálogo: ${online.join(", ")}. El default online es ${file.onlineDefault.id}.`;
  }
  return `La sucursal ${id} no tiene precio en el payload de Constructor. El default online es ${file.onlineDefault.id}.`;
}

export function cotoFallbackWarning(requestedStoreId: string, usedStoreId: string): string {
  return `${cotoMissingStoreWarning(requestedStoreId)} Se publican precios de la sucursal ${padCotoStore(usedStoreId)} porque se pidió como respaldo. No son de la sucursal ${padCotoStore(requestedStoreId)}.`;
}

/** Nota de zona cuando el CP cae en una sucursal física que no es la que estamos cotizando. */
export function cotoPostalNote(postalCode: string | undefined, storeId: string): string | undefined {
  if (!postalCode) return undefined;
  const file = loadCotoPricing();
  const postal = normalizePostal(postalCode);
  const hint = file.postalHints.find((entry) => entry.postalCodes.includes(postal));
  if (!hint) return undefined;
  const branch = file.stores.find((store) => padCotoStore(store.id) === padCotoStore(hint.branchId));
  if (!branch) return undefined;
  if (padCotoStore(storeId) === padCotoStore(branch.id)) return undefined;
  const catalog = branch.inOnlineCatalog
    ? `esa sucursal sí está en el catálogo online`
    : `esa sucursal no publica precio en Constructor (revisado ${file.checkedOn})`;
  return `CP ${postal}: la sucursal física de ${branch.name} es ${padCotoStore(branch.id)} y ${catalog}. Los precios de esta respuesta son de la sucursal ${padCotoStore(storeId)}. ${hint.note}`;
}
