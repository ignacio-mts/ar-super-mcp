import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { formatArs } from "./money.js";
import type { Cart, CartItem, Product, Promo } from "./types.js";

const TOKEN_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const TOKEN_TTL_MS = 30 * 60 * 1000;

export interface CheckoutPreview {
  token: string;
  expiresAt: string;
  cartFingerprint: string;
  summary: string;
}

export function dataDir(): string {
  return process.env.AR_SUPER_DATA_DIR || join(homedir(), ".ar-super-mcp");
}

function cartPath(store: string): string {
  return join(dataDir(), "carts", `${store}.json`);
}

function previewPath(store: string): string {
  return join(dataDir(), "checkout", `${store}.json`);
}

function prefsPath(store: string): string {
  return join(dataDir(), "location", `${store}.json`);
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(join(path, ".."), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  renameSync(tmp, path);
}

function readJson<T>(path: string): T | null {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return null;
  }
}

const locks = new Map<string, Promise<unknown>>();

export async function withLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(key) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  locks.set(
    key,
    run.then(
      () => undefined,
      () => undefined,
    ),
  );
  return run;
}

export function emptyCart(store: string): Cart {
  return { store, items: [], updatedAt: new Date().toISOString() };
}

export function loadCart(store: string): Cart {
  return readJson<Cart>(cartPath(store)) ?? emptyCart(store);
}

export function saveCart(cart: Cart): Cart {
  cart.updatedAt = new Date().toISOString();
  writeJson(cartPath(cart.store), cart);
  return cart;
}

export interface LocationPrefs {
  postalCode?: string;
  storeId?: string;
  sellerId?: string;
}

export function loadPrefs(store: string): LocationPrefs {
  return readJson<LocationPrefs>(prefsPath(store)) ?? {};
}

export function savePrefs(store: string, prefs: LocationPrefs): LocationPrefs {
  writeJson(prefsPath(store), prefs);
  return prefs;
}

export function itemFromProduct(product: Product, quantity: number): CartItem {
  return {
    productId: product.id,
    skuId: product.skuId,
    sellerId: product.sellerId,
    name: product.name,
    quantity,
    price: product.price ?? 0,
    listPrice: product.listPrice ?? product.price ?? 0,
    ean: product.ean,
    url: product.url,
    imageUrl: product.imageUrl,
    promos: product.promos,
    unit: product.unit,
    available: product.available,
  };
}

export function cartFingerprint(cart: Cart): string {
  return JSON.stringify(
    cart.items.map((item) => [item.skuId, item.quantity, item.price, item.sellerId || ""]),
  );
}

export function cartTotal(cart: Cart): number {
  if (cart.remote?.synced && cart.remote.total != null) return cart.remote.total;
  return Math.round(cart.items.reduce((sum, item) => sum + item.price * item.quantity, 0) * 100) / 100;
}

function promoLine(promo: Promo): string {
  const bits = [promo.label];
  if (promo.promoPrice != null) bits.push(`promo ${formatArs(promo.promoPrice)}`);
  if (promo.percentOff != null) bits.push(`${promo.percentOff}%`);
  if (promo.description && promo.description !== promo.label) bits.push(promo.description);
  return bits.join(" — ");
}

export function renderSummary(cart: Cart, storeName: string, deepLinks: Array<{ label: string; url: string }>): string {
  const lines: string[] = [];
  lines.push(`Resumen para confirmar — ${storeName}`);
  if (cart.postalCode) lines.push(`Código postal: ${cart.postalCode}`);
  if (cart.pricingStoreId) lines.push(`Sucursal de precios: ${cart.pricingStoreId}`);
  lines.push("");
  if (cart.items.length === 0) {
    lines.push("El carrito está vacío.");
  }
  for (const item of cart.items) {
    const unit = item.unit ? ` · ${item.unit.label}` : "";
    const list =
      item.listPrice > item.price + 0.009 ? ` (lista ${formatArs(item.listPrice)})` : "";
    const stock = item.available ? "" : " · SIN STOCK";
    lines.push(`- ${item.name} × ${item.quantity} — ${formatArs(item.price)}${list}${unit}${stock}`);
    for (const promo of item.promos) lines.push(`  Promo: ${promoLine(promo)}`);
  }
  lines.push("");
  lines.push(`Total estimado: ${formatArs(cartTotal(cart))}`);
  if (cart.remote && !cart.remote.synced) {
    lines.push(`El total sale del catálogo. El carrito remoto no se pudo sincronizar: ${cart.remote.messages.join(" ")}`);
  } else if (cart.remote?.synced) {
    lines.push("El total sale del checkout anónimo de la tienda (orderForm).");
  }
  lines.push("");
  lines.push("Esto NO hace el pedido ni cobra. El pago queda en el sitio de la cadena.");
  for (const link of deepLinks) lines.push(`${link.label}: ${link.url}`);
  return lines.join("\n");
}

function newToken(): string {
  const bytes = randomBytes(8);
  let token = "";
  for (const byte of bytes) token += TOKEN_ALPHABET[byte % TOKEN_ALPHABET.length];
  return token;
}

export function prepareCheckout(cart: Cart, storeName: string, deepLinks: Array<{ label: string; url: string }>): CheckoutPreview {
  const summary = renderSummary(cart, storeName, deepLinks);
  const preview: CheckoutPreview = {
    token: newToken(),
    expiresAt: new Date(Date.now() + TOKEN_TTL_MS).toISOString(),
    cartFingerprint: cartFingerprint(cart),
    summary,
  };
  writeJson(previewPath(cart.store), preview);
  return preview;
}

export function loadPreview(store: string): CheckoutPreview | null {
  return readJson<CheckoutPreview>(previewPath(store));
}

export function consumePreview(store: string): void {
  writeJson(previewPath(store), { consumedAt: new Date().toISOString() });
}

export interface ConfirmResult {
  ok: boolean;
  orderPlaced: false;
  message: string;
}

export function assertConfirmation(store: string, cart: Cart, token: string, confirm: boolean): ConfirmResult {
  if (confirm !== true) {
    return {
      ok: false,
      orderPlaced: false,
      message: "Falta confirm=true. No se avanza sin una confirmación explícita.",
    };
  }
  const preview = loadPreview(store);
  if (!preview?.token || !preview.expiresAt) {
    return {
      ok: false,
      orderPlaced: false,
      message: "No hay un checkout preparado. Llamá checkout_prepare y mostrale el resumen a la persona.",
    };
  }
  if (preview.token !== token.trim().toUpperCase() && preview.token !== token.trim()) {
    return {
      ok: false,
      orderPlaced: false,
      message: "El token no coincide. Volvé a preparar el checkout y pedí confirmación de nuevo.",
    };
  }
  if (Date.parse(preview.expiresAt) < Date.now()) {
    return {
      ok: false,
      orderPlaced: false,
      message: "El token venció. Prepará el checkout otra vez.",
    };
  }
  if (preview.cartFingerprint !== cartFingerprint(cart)) {
    return {
      ok: false,
      orderPlaced: false,
      message: "El carrito cambió desde el resumen. Prepará el checkout de nuevo.",
    };
  }
  consumePreview(store);
  return {
    ok: true,
    orderPlaced: false,
    message: "Confirmación aceptada. No se envió ningún pedido ni se cobró nada.",
  };
}
