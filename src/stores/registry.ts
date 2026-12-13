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
        "El almacén no llega a los CP 1722, 1723 y 1724 (simulación cannotBeDelivered el 2026-12-13); la búsqueda reintenta 1718 y después 1714 y lo avisa. " +
        VTEX_NOTE,
    }),
    createVtexStore({
      id: "carrefour",
      name: "Carrefour",
      baseUrl: "https://www.carrefour.com.ar",
      limitations:
        VTEX_NOTE +
        " Las promos de Tarjeta Carrefour llegan como teaser y no bajan el precio de góndola. El almacén no llega a los CP 1722, 1716, 1723, 1724 y 1748 (simulación cannotBeDelivered el 2026-12-13); la búsqueda reintenta 1718 y después 1714 y lo avisa.",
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
  {
    name: "Makro",
    reason:
      "Revisado el 2026-12-13: makro.com.ar es un WordPress de sucursales. No hay API pública de catálogo (el path VTEX responde 404). Sin precio de góndola para comparar.",
  },
  {
    name: "Maxiconsumo",
    reason:
      "Revisado el 2026-12-13: la tienda es Magento. /search/ajax/suggest/ devuelve títulos y cantidades, no precios. La búsqueda es HTML del tema. No hay un JSON de góndola estable y sin credenciales.",
  },
  {
    name: "Diarco",
    reason:
      "Revisado el 2026-12-13: wp-json/wc/store/products responde, pero el precio viene en 0 y la moneda en USD. La ficha es por sucursal (por ejemplo Coinco) y no es un precio de góndola de CABA/AMBA.",
  },
];
