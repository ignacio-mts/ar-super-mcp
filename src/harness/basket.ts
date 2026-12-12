/** Búsquedas que cubren las rondas de QA. Cada una se graba en las siete cadenas. */
export const BASKET_QUERIES = [
  "pollo",
  "azucar",
  "te",
  "atun",
  "manzana",
  "papas",
  "galletitas",
  "yerba",
  "leche",
  "arroz",
  "aceite",
  "fideos",
  "cerveza",
  "agua",
  "lavandina",
  "jabon en polvo",
  "queso",
  "huevos",
  "cafe",
  "harina",
] as const;

export interface RecordedCase {
  id: string;
  store: string;
  query: string;
  limit: number;
  postalCode: string;
  round13?: boolean;
}

export function basketCases(stores: string[]): RecordedCase[] {
  const cases: RecordedCase[] = [];
  for (const store of stores) {
    for (const query of BASKET_QUERIES) {
      cases.push({
        id: `${store}-${query.replace(/\s+/g, "-")}`,
        store,
        query,
        limit: 8,
        postalCode: "1425",
      });
    }
  }
  return cases;
}

/** Búsquedas puntuales de la ronda 13. El test exige el producto y el tamaño corregido. */
export function round13Cases(): RecordedCase[] {
  return [
    { id: "r13-changomas-pan-panchos", store: "changomas", query: "Pan Lactal Para Panchos", limit: 8, postalCode: "1425", round13: true },
    { id: "r13-changomas-pan-hamburguesas", store: "changomas", query: "Pan Lactal Para Hamburguesas", limit: 8, postalCode: "1425", round13: true },
    { id: "r13-carrefour-opera", store: "carrefour", query: "Obleas Opera", limit: 8, postalCode: "1425", round13: true },
    { id: "r13-changomas-atun-check", store: "changomas", query: "Atun Check 80", limit: 8, postalCode: "1425", round13: true },
    { id: "r13-dia-pollo", store: "dia", query: "pollo", limit: 8, postalCode: "1425", round13: true },
    { id: "r13-dia-galletitas", store: "dia", query: "galletitas", limit: 8, postalCode: "1425", round13: true },
    { id: "r13-dia-arroz", store: "dia", query: "arroz", limit: 8, postalCode: "1425", round13: true },
    { id: "r13-changomas-te", store: "changomas", query: "te la virginia", limit: 8, postalCode: "1425", round13: true },
  ];
}
