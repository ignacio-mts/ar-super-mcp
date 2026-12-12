import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  assertConfirmation,
  cartTotal,
  emptyCart,
  itemFromProduct,
  loadCart,
  loadPrefs,
  prepareCheckout,
  renderSummary,
  saveCart,
  savePrefs,
  withLock,
} from "../core/cart.js";
import { StoreRequestError } from "../core/http.js";
import { normalizePostal } from "../core/money.js";
import type { Cart, StoreAdapter, StoreContext } from "../core/types.js";
import { compareSearch } from "../stores/compare.js";
import { SKIPPED_CHAINS } from "../stores/registry.js";

const VERSION = "0.1.0";

const searchShape = {
  query: z.string().min(1).describe("Qué buscar, por ejemplo leche o yerba"),
  limit: z.number().int().min(1).max(24).optional().describe("Máximo de resultados. Default 8"),
  postal_code: z.string().optional().describe("CP de CABA/AMBA. Default 1425 o AR_SUPER_POSTAL_CODE"),
  store_id: z.string().optional().describe("Coto: código de sucursal de precios. Default 200"),
  seller_id: z.string().optional().describe("VTEX: seller puntual, si ya lo conocés"),
  sort: z.enum(["relevance", "price_asc", "price_desc"]).optional(),
};

const idShape = {
  id: z.string().min(1).describe("Id de producto, SKU o EAN"),
  postal_code: z.string().optional(),
  store_id: z.string().optional(),
  seller_id: z.string().optional(),
};

function ok(data: Record<string, unknown>) {
  const clean = JSON.parse(JSON.stringify(data)) as Record<string, unknown>;
  return {
    content: [{ type: "text" as const, text: JSON.stringify(clean, null, 2) }],
    structuredContent: clean,
  };
}

function fail(error: unknown, storeId?: string, code = "site_failed") {
  const message = typeof error === "string" ? error : error instanceof Error ? error.message : "No se pudo completar";
  const body: Record<string, unknown> = {
    error: true,
    code,
    message,
    ...(storeId ? { store: storeId } : {}),
    ...(error instanceof StoreRequestError ? { status: error.status, url: error.url } : {}),
  };
  return {
    isError: true,
    content: [{ type: "text" as const, text: JSON.stringify(body, null, 2) }],
    structuredContent: body,
  };
}

function contextFor(store: StoreAdapter, args: {
  postal_code?: string;
  store_id?: string;
  seller_id?: string;
  limit?: number;
  sort?: "relevance" | "price_asc" | "price_desc";
}): StoreContext {
  const prefs = loadPrefs(store.id);
  return {
    postalCode: args.postal_code || prefs.postalCode,
    storeId: args.store_id || prefs.storeId,
    sellerId: args.seller_id || prefs.sellerId,
    limit: args.limit,
    sort: args.sort,
  };
}

function applyContext(cart: Cart, ctx: StoreContext): Cart {
  cart.postalCode = normalizePostal(ctx.postalCode);
  if (ctx.storeId) cart.pricingStoreId = ctx.storeId;
  return cart;
}

async function sync(store: StoreAdapter, cart: Cart): Promise<Cart> {
  if (!store.quoteCart) {
    cart.remote = {
      synced: false,
      messages: ["El carrito queda en este servidor. La cadena no acepta un carrito anónimo."],
    };
    return cart;
  }
  const quote = await store.quoteCart(cart);
  cart.remote = {
    synced: quote.synced,
    orderFormId: quote.orderFormId,
    total: quote.total,
    checkoutUrl: quote.checkoutUrl,
    messages: quote.messages,
  };
  if (quote.synced) {
    for (const item of cart.items) {
      const remote = quote.items.find((entry) => entry.skuId === item.skuId);
      if (!remote) continue;
      item.price = remote.price;
      item.listPrice = remote.listPrice;
      item.available = remote.available;
    }
  }
  return cart;
}

function deepLinks(store: StoreAdapter, cart: Cart): Array<{ label: string; url: string }> {
  const links: Array<{ label: string; url: string }> = [];
  if (cart.remote?.checkoutUrl) links.push({ label: "Carrito en la tienda", url: cart.remote.checkoutUrl });
  for (const item of cart.items) links.push({ label: item.name, url: item.url });
  if (links.length === 0) links.push({ label: store.name, url: store.homepage });
  return links;
}

function cartPayload(store: StoreAdapter, cart: Cart) {
  return {
    store: store.id,
    storeName: store.name,
    total: cartTotal(cart),
    currency: "ARS",
    loginRequiredToBuildCart: store.loginRequiredToBuildCart,
    loginRequiredToPay: store.loginRequiredToPay,
    orderPlaced: false,
    cart,
    deepLinks: deepLinks(store, cart),
    summary: renderSummary(cart, store.name, deepLinks(store, cart)),
  };
}

export function createStoreServer(store: StoreAdapter): McpServer {
  const mcp = new McpServer(
    { name: `ar-super-${store.id}`, version: VERSION },
    {
      instructions: [
        `Adaptador de ${store.name}. Los campos de precio, stock, promo, EAN y raw salen del sitio.`,
        "sizeFromName (source name) es un parseo del nombre y no está verificado. derivedUnitPrice es precio dividido por ese tamaño. unitPrice (source site) es un precio por unidad que el sitio publicó.",
        "Si hace falta decidir si dos productos son comparables o si un precio es un outlier, hacelo vos: este servidor no lo hace.",
        "Nunca llames checkout_confirm sin mostrarle el resumen de checkout_prepare a la persona y recibir un sí explícito.",
        "checkout_confirm no paga ni envía el pedido: devuelve el link para terminar en el sitio.",
        store.limitations,
      ].join(" "),
    },
  );

  mcp.registerTool(
    "search_products",
    {
      title: "Buscar productos",
      description: `Busca en ${store.name} y devuelve lo que responde el sitio: nombre, precio, lista, promo, stock, marca, EAN, URL, imagen y sucursal. En Jumbo, Disco y Vea listPrice es PriceWithoutDiscount en pesos: el ListPrice del payload está en centavos y no se publica. raw trae gramaje, measurementUnit, unitMultiplier, PrecioPorUnd o product_format sin interpretar. sizeFromName (source name) es el primer tamaño del nombre, con count si hay un conteo, y no está verificado. derivedUnitPrice (source derived) es price / ese tamaño. unitPrice (source site) solo aparece si el sitio publica un precio por unidad. No filtra por relevancia ni marca outliers. Si el sitio falla, el error es estructurado y no una lista vacía.`,
      inputSchema: searchShape,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const result = await store.search(args.query, contextFor(store, args));
        return ok({ ...result, limitations: store.limitations });
      } catch (error) {
        return fail(error, store.id);
      }
    },
  );

  mcp.registerTool(
    "get_product",
    {
      title: "Detalle de producto",
      description:
        "Trae un producto por id de la tienda, SKU o EAN, con los mismos campos crudos que la búsqueda. Si no está, el error es not_found. Si el sitio no responde, el error es site_failed.",
      inputSchema: idShape,
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const product = await store.getProduct(args.id, contextFor(store, args));
        if (!product) return fail(`No encontré ${args.id} en ${store.name}`, store.id, "not_found");
        return ok({ product });
      } catch (error) {
        return fail(error, store.id);
      }
    },
  );

  mcp.registerTool(
    "list_locations",
    {
      title: "Sucursales y código postal",
      description: "Lista el CP activo y, si la cadena lo publica, sellers o sucursales. Default CABA 1425.",
      inputSchema: {
        postal_code: z.string().optional(),
        store_id: z.string().optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      try {
        const locations = await store.listLocations(contextFor(store, args));
        return ok({ store: store.id, locations });
      } catch (error) {
        return fail(error, store.id);
      }
    },
  );

  mcp.registerTool(
    "set_location",
    {
      title: "Elegir zona",
      description: "Guarda el CP o la sucursal de precios para las próximas búsquedas y el carrito de esta cadena.",
      inputSchema: {
        postal_code: z.string().optional(),
        store_id: z.string().optional(),
        seller_id: z.string().optional(),
      },
    },
    async (args) => {
      const current = loadPrefs(store.id);
      const next = savePrefs(store.id, {
        postalCode: args.postal_code ? normalizePostal(args.postal_code) : current.postalCode,
        storeId: args.store_id || current.storeId,
        sellerId: args.seller_id || current.sellerId,
      });
      return ok({ store: store.id, location: next, postalCode: normalizePostal(next.postalCode) });
    },
  );

  mcp.registerTool(
    "cart_add",
    {
      title: "Agregar al carrito",
      description: "Suma unidades de un producto. En cadenas VTEX también las carga en un orderForm anónimo.",
      inputSchema: {
        product_id: z.string().min(1),
        quantity: z.number().int().min(1).max(50).optional(),
        postal_code: z.string().optional(),
        store_id: z.string().optional(),
        seller_id: z.string().optional(),
      },
    },
    async (args) => {
      try {
        return await withLock(store.id, async () => {
          const ctx = contextFor(store, args);
          const product = await store.getProduct(args.product_id, ctx);
          if (!product) return fail(`No encontré ${args.product_id} en ${store.name}`, store.id, "not_found");
          const cart = applyContext(loadCart(store.id), ctx);
          const quantity = args.quantity ?? 1;
          const existing = cart.items.find((item) => item.skuId === product.skuId);
          if (existing) existing.quantity += quantity;
          else cart.items.push(itemFromProduct(product, quantity));
          await sync(store, cart);
          saveCart(cart);
          return ok(cartPayload(store, cart));
        });
      } catch (error) {
        return fail(error, store.id);
      }
    },
  );

  mcp.registerTool(
    "cart_update",
    {
      title: "Cambiar cantidad",
      description: "Fija la cantidad de un producto. 0 lo saca del carrito.",
      inputSchema: {
        product_id: z.string().min(1).describe("Id de producto o SKU que ya está en el carrito"),
        quantity: z.number().int().min(0).max(50),
      },
    },
    async (args) => {
      return withLock(store.id, async () => {
        const cart = loadCart(store.id);
        const item = cart.items.find((entry) => entry.productId === args.product_id || entry.skuId === args.product_id);
        if (!item) return fail("Ese producto no está en el carrito");
        if (args.quantity === 0) cart.items = cart.items.filter((entry) => entry !== item);
        else item.quantity = args.quantity;
        await sync(store, cart);
        saveCart(cart);
        return ok(cartPayload(store, cart));
      });
    },
  );

  mcp.registerTool(
    "cart_remove",
    {
      title: "Sacar del carrito",
      description: "Quita un producto del carrito.",
      inputSchema: { product_id: z.string().min(1) },
    },
    async (args) => {
      return withLock(store.id, async () => {
        const cart = loadCart(store.id);
        const before = cart.items.length;
        cart.items = cart.items.filter((item) => item.productId !== args.product_id && item.skuId !== args.product_id);
        if (cart.items.length === before) return fail("Ese producto no está en el carrito");
        await sync(store, cart);
        saveCart(cart);
        return ok(cartPayload(store, cart));
      });
    },
  );

  mcp.registerTool(
    "cart_view",
    {
      title: "Ver carrito",
      description: "Muestra el carrito, el total y los links. No compra nada.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      return withLock(store.id, async () => {
        const cart = loadCart(store.id);
        if (cart.items.length) await sync(store, cart);
        saveCart(cart);
        return ok(cartPayload(store, cart));
      });
    },
  );

  mcp.registerTool(
    "cart_clear",
    {
      title: "Vaciar carrito",
      description: "Vacía el carrito local y, si existe, el orderForm anónimo.",
      inputSchema: {},
    },
    async () => {
      return withLock(store.id, async () => {
        const previous = loadCart(store.id);
        const cart = emptyCart(store.id);
        cart.postalCode = previous.postalCode;
        cart.pricingStoreId = previous.pricingStoreId;
        cart.remote = previous.remote;
        cart.items = [];
        await sync(store, cart);
        saveCart(cart);
        return ok(cartPayload(store, cart));
      });
    },
  );

  mcp.registerTool(
    "checkout_prepare",
    {
      title: "Preparar confirmación",
      description:
        "Arma el resumen que hay que mostrarle a la persona antes de seguir. Devuelve un token. No paga ni envía el pedido.",
      inputSchema: {},
    },
    async () => {
      return withLock(store.id, async () => {
        const cart = loadCart(store.id);
        if (cart.items.length === 0) return fail("El carrito está vacío");
        await sync(store, cart);
        saveCart(cart);
        const links = deepLinks(store, cart);
        const preview = prepareCheckout(cart, store.name, links);
        return ok({
          orderPlaced: false,
          confirmation_token: preview.token,
          expiresAt: preview.expiresAt,
          summary: preview.summary,
          deepLinks: links,
          instruction:
            "Mostrá el resumen y pedí un sí explícito. Solo después llamá checkout_confirm con confirmation_token y confirm=true. Igual no se va a cobrar nada.",
        });
      });
    },
  );

  mcp.registerTool(
    "checkout_confirm",
    {
      title: "Confirmar handoff",
      description:
        "Valida el token de checkout_prepare. No crea la orden ni cobra: devuelve los links para que la persona pague en el sitio.",
      inputSchema: {
        confirmation_token: z.string().min(4),
        confirm: z.boolean().describe("Tiene que ser true. Si es false, no se hace nada."),
      },
    },
    async (args) => {
      return withLock(store.id, async () => {
        const cart = loadCart(store.id);
        const verdict = assertConfirmation(store.id, cart, args.confirmation_token, args.confirm);
        if (!verdict.ok) return fail(verdict.message);
        const links = deepLinks(store, cart);
        return ok({
          orderPlaced: false,
          paymentTaken: false,
          confirmed: true,
          message: verdict.message,
          loginRequiredToPay: store.loginRequiredToPay,
          nextStep: store.loginRequiredToPay
            ? "Abrí el link, iniciá sesión en la tienda si te lo pide y pagá ahí. Este servidor no tiene usuario ni tarjeta."
            : "Abrí el link para revisar el carrito en la tienda.",
          summary: renderSummary(cart, store.name, links),
          deepLinks: links,
        });
      });
    },
  );

  return mcp;
}

export function createCompareServer(stores: StoreAdapter[]): McpServer {
  const mcp = new McpServer(
    { name: "ar-super-compare", version: VERSION },
    {
      instructions:
        "Reparte la búsqueda en las siete cadenas y agrupa solo por EAN exacto. No completa por código de barras, no infiere tamaños entre cadenas y no marca outliers. La comparabilidad la decide quien llama. No arma pedidos.",
    },
  );

  mcp.registerTool(
    "compare_products",
    {
      title: "Comparar cadenas",
      description:
        "Busca el mismo texto en todas las cadenas. chains trae el resultado crudo de cada una, o un error estructurado si esa cadena no respondió. groups junta ofertas con el mismo EAN, carácter por carácter, y priceRange es el mínimo y el máximo del precio de góndola de ese EAN. No hay grupos difusos ni precios por unidad inferidos.",
      inputSchema: {
        query: z.string().min(1),
        limit_per_store: z.number().int().min(1).max(10).optional(),
        postal_code: z.string().optional(),
        store_id: z.string().optional().describe("Sucursal de precios de Coto. Default 200"),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async (args) => {
      const report = await compareSearch(stores, args.query, {
        postalCode: args.postal_code,
        storeId: args.store_id,
        limit: args.limit_per_store ?? 5,
      });
      return ok(report as unknown as Record<string, unknown>);
    },
  );

  mcp.registerTool(
    "list_chains",
    {
      title: "Cadenas disponibles",
      description: "Lista las cadenas conectadas y las que quedaron afuera, con el motivo.",
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => {
      return ok({
        chains: stores.map((store) => ({
          id: store.id,
          name: store.name,
          homepage: store.homepage,
          loginRequiredToBuildCart: store.loginRequiredToBuildCart,
          loginRequiredToPay: store.loginRequiredToPay,
          limitations: store.limitations,
        })),
        skipped: SKIPPED_CHAINS,
      });
    },
  );

  return mcp;
}
