import { createCotoStore } from "./coto.js";
import type { StoreAdapter } from "../core/types.js";
import { createVtexStore } from "./vtex.js";

const VTEX_NOTE =
  "Catálogo público de VTEX (catalog_system) y carrito anónimo (orderForm). El precio de góndola de Jumbo, Disco y Vea a veces trae el precio de lista multiplicado por 100: se normaliza. El stock del seller principal puede ser un tope (99999) y no el stock de una sucursal. Pagar exige login en el sitio; este servidor no lo hace.";

export function allStores(): StoreAdapter[] {
  return [
    createCotoStore(),
    createVtexStore({
      id: "changomas",
      name: "ChangoMás (Más Online)",
      baseUrl: "https://www.masonline.com.ar",
      limitations:
        "ChangoMás / ex Walmart Argentina vende online en masonline.com.ar (Más Online). changomas.com.ar no es el checkout. " +
        VTEX_NOTE,
    }),
    createVtexStore({
      id: "carrefour",
      name: "Carrefour",
      baseUrl: "https://www.carrefour.com.ar",
      limitations: VTEX_NOTE + " Las promos de Tarjeta Carrefour llegan como teaser y no bajan el precio de góndola.",
    }),
    createVtexStore({
      id: "jumbo",
      name: "Jumbo",
      baseUrl: "https://www.jumbo.com.ar",
      limitations:
        VTEX_NOTE +
        " El endpoint de regiones por CP suele fallar; la sesión pública (/api/sessions) sí cambia el precio.",
    }),
    createVtexStore({
      id: "disco",
      name: "Disco",
      baseUrl: "https://www.disco.com.ar",
      limitations: VTEX_NOTE,
    }),
    createVtexStore({
      id: "vea",
      name: "Vea",
      baseUrl: "https://www.vea.com.ar",
      limitations: VTEX_NOTE,
    }),
    createVtexStore({
      id: "dia",
      name: "Día",
      baseUrl: "https://diaonline.supermercadosdia.com.ar",
      limitations:
        "El sitio público es diaonline.supermercadosdia.com.ar (diaonline.com.ar redirige y a veces rompe el path). " +
        VTEX_NOTE,
    }),
    createVtexStore({
      id: "toledo",
      name: "Toledo",
      baseUrl: "https://www.toledodigital.com.ar",
      limitations:
        "Supermercados Toledo tiene venta online en VTEX. La cobertura fuerte es Mar del Plata y provincia, no solo CABA. " +
        VTEX_NOTE,
    }),
  ];
}

export function getStore(id: string): StoreAdapter {
  const store = allStores().find((entry) => entry.id === id);
  if (!store) {
    throw new Error(`Cadena desconocida: ${id}. Opciones: ${allStores().map((entry) => entry.id).join(", ")}, compare`);
  }
  return store;
}

export const SKIPPED_CHAINS: Array<{ name: string; reason: string }> = [
  {
    name: "La Anónima",
    reason:
      "No expone el catálogo VTEX ni otra API pública de búsqueda. El sitio es HTML propio y el grueso de la red está en la Patagonia, no en CABA.",
  },
  {
    name: "Cooperativa Obrera",
    reason: "La red es del sur bonaerense (Bahía Blanca y alrededores), con poca cobertura de compra online en CABA/AMBA.",
  },
  {
    name: "Mercado Libre Supermercado",
    reason:
      "La búsqueda pública de api.mercadolibre.com respondió 403 desde este entorno y armar un carrito exige OAuth de un usuario. No hay un checkout anónimo usable.",
  },
  {
    name: "Farmacity",
    reason: "El catálogo VTEX responde, pero es farmacia y perfumería, no un supermercado de alimentos.",
  },
];
