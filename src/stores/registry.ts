import { createCotoStore } from "./coto.js";
import type { StoreAdapter } from "../core/types.js";
import { createVtexStore } from "./vtex.js";

const VTEX_NOTE =
  "Catálogo público de VTEX. El precio publicado es el lowPrice de priceRange si el payload lo trae, y si no, commertialOffer.Price. Los dos ya están en pesos. El stock 99999 es un tope del seller (stockReliable false). Pagar exige login en el sitio; este servidor no lo hace.";

const CENCOSUD_LIST =
  " En Jumbo, Disco y Vea el listPrice publicado es commertialOffer.PriceWithoutDiscount, en pesos, cuando no queda debajo del precio de góndola. priceRange.listPrice y commertialOffer.ListPrice de esas cadenas están en centavos y no se publican; si falta PriceWithoutDiscount, ese ListPrice se divide por 100. Si el resultado queda debajo del precio, el sitio no muestra esa lista y se publica el precio de góndola.";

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
        CENCOSUD_LIST +
        " El endpoint de regiones por CP suele fallar; la sesión pública (/api/sessions) sí cambia el precio.",
    }),
    createVtexStore({
      id: "disco",
      name: "Disco",
      baseUrl: "https://www.disco.com.ar",
      limitations: VTEX_NOTE + CENCOSUD_LIST,
    }),
    createVtexStore({
      id: "vea",
      name: "Vea",
      baseUrl: "https://www.vea.com.ar",
      limitations: VTEX_NOTE + CENCOSUD_LIST,
    }),
    createVtexStore({
      id: "dia",
      name: "Día",
      baseUrl: "https://diaonline.supermercadosdia.com.ar",
      limitations:
        "El sitio público es diaonline.supermercadosdia.com.ar (diaonline.com.ar redirige y a veces rompe el path). " +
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
    name: "Toledo",
    reason:
      "Tiene tienda VTEX, pero la cobertura fuerte es Mar del Plata y provincia, no CABA/AMBA. Se sacó del servidor, del comparador y del puerto 8788 para que no ensucie el ranking.",
  },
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
