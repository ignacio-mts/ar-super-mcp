import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { searchWithFallback } from "../core/fallback.js";
import { resolveProductWithPeers, sameBrandLine } from "../core/specs.js";
import { compareSearch, groupOffers } from "../stores/compare.js";
import { mapCotoHit } from "../stores/coto.js";
import { mapVtexProduct } from "../stores/vtex.js";
import type { Product, SearchResult, StoreAdapter } from "../core/types.js";

function product(partial: Partial<Product> & Pick<Product, "name">): Product {
  return {
    store: "carrefour",
    id: partial.ean || partial.name,
    skuId: "1",
    url: "https://example.test/p",
    price: 1000,
    listPrice: 1000,
    currency: "ARS",
    available: true,
    stockReliable: true,
    promos: [],
    ...partial,
  };
}

describe("ronda 6", () => {
  it("rollo de cocina trae rollos reales y descarta servilletas", async () => {
    const calls: string[] = [];
    const found = await searchWithFallback("rollo de cocina", 6, async (text) => {
      calls.push(text);
      if (text === "Elegante") {
        return [
          product({ name: "Servilletas de papel Elegante 80 u.", brand: "Elegante", ean: "7793344902057", price: 1700 }),
          product({
            name: "Rollo de cocina Elegante x3 50 paños",
            brand: "Elegante",
            ean: "7793344904013",
            price: 1989,
          }),
        ];
      }
      if (text === "Elite") {
        return [
          product({ name: "Servilleta Elite Ultra Suave 100 uni", brand: "Elite", ean: "7790250023845" }),
          product({
            name: "Rollo de cocina Elite Ultra Absorbente 60 paños 3 uni",
            brand: "Elite",
            ean: "7790250022053",
            price: 4100,
          }),
        ];
      }
      return [];
    });
    assert.equal(found.matchedVia, "brand");
    assert.match(found.fallbackQuery || "", /Elegante/);
    assert.equal(calls.includes("rollo de cocinas"), false);
    assert.ok(found.products.length >= 1);
    assert.ok(found.products.every((item) => /rollo/.test(item.name.toLowerCase()) && /cocina/.test(item.name.toLowerCase())));
    assert.equal(found.products.some((item) => /servillet/i.test(item.name)), false);
    assert.equal(found.products.some((item) => item.ean === "7793344904013" && item.price === 1989), true);

    const byPhrase = await searchWithFallback("rollo cocina", 4, async (text) => {
      if (text !== "rollo de cocina") return [];
      return [
        product({ name: "Rollo de cocina Sussex clásico 50 paños 3 uni", brand: "Sussex", ean: "7790250056881", price: 3100 }),
        product({ name: "Servilleta Sussex Clásica 80 uni", brand: "Sussex", ean: "7790250057765", price: 2309 }),
      ];
    });
    assert.equal(byPhrase.matchedVia, "variant");
    assert.equal(byPhrase.fallbackQuery, "rollo de cocina");
    assert.deepEqual(
      byPhrase.products.map((item) => item.ean),
      ["7790250056881"],
    );
  });

  it("sin stock el precio es null y no entra al priceRange", () => {
    const coto = mapCotoHit(
      {
        value: "Rollo De Cocina Elite Ultra Absorbente 60 Paños 3 Un",
        data: {
          id: "prod1",
          sku_id: "sku1",
          product_brand: "Elite",
          product_main_ean: "7790250022053",
          product_list_price: 3454.99,
          store_availability: [],
          price: [{ store: "200", listPrice: 3454.99, priceWithoutTax: 2855 }],
        },
      },
      "200",
    );
    assert.ok(coto);
    assert.equal(coto.available, false);
    assert.equal(coto.price, null);
    assert.equal(coto.listPrice, null);
    const inStock: Product = {
      store: "carrefour",
      id: "cf",
      skuId: "cf",
      name: "Rollo de cocina Elite Ultra Absorbente 60 paños 3 uni",
      brand: "Elite",
      ean: "7790250022053",
      url: "https://example.test/cf",
      price: 4100,
      listPrice: 4100,
      currency: "ARS",
      available: true,
      stockReliable: true,
      promos: [],
    };
    const leaked: Product = { ...coto, price: 3454.99, listPrice: 3454.99, available: false };
    const groups = groupOffers([
      { store: "coto", storeName: "Coto", query: "rollo de cocina", products: [leaked] },
      { store: "carrefour", storeName: "Carrefour", query: "rollo de cocina", products: [inStock] },
    ]);
    assert.equal(groups.length, 1);
    assert.deepEqual(groups[0]?.priceRange, { minPrice: 4100, maxPrice: 4100 });
    const onlyOut = groupOffers([{ store: "coto", storeName: "Coto", query: "rollo de cocina", products: [coto] }]);
    assert.equal(onlyOut[0]?.priceRange, null);
  });

  it("el mega rollo de Día queda en 1 unidad en search y en compare", () => {
    const sheet = { UnidaddeMedida: "1 UD", PrecioPorUnd: "2950.00" };
    const mega = mapVtexProduct(
      {
        productId: "mega",
        productName: "Mega Rollo De Cocina Dia 200 Paños 1 Ud.",
        brand: "DIA",
        properties: Object.entries(sheet).map(([name, value]) => ({ name, values: [value] })),
        items: [
          {
            itemId: "mega",
            ean: "8480017258922",
            sellers: [{ sellerId: "1", commertialOffer: { Price: 2950, ListPrice: 2950, AvailableQuantity: 12, IsAvailable: true } }],
          },
        ],
      },
      "dia",
    );
    const triple = mapVtexProduct(
      {
        productId: "triple",
        productName: "Rollo de Cocina 50 paños 3 Ud.",
        brand: "DIA",
        properties: [{ name: "UnidaddeMedida", values: ["1 UD"] }],
        items: [
          {
            itemId: "triple",
            ean: "8480017258001",
            sellers: [{ sellerId: "1", commertialOffer: { Price: 2449, ListPrice: 2449, AvailableQuantity: 4, IsAvailable: true } }],
          },
        ],
      },
      "dia",
    );
    assert.ok(mega && triple);
    assert.equal(sameBrandLine(mega, triple), true);
    assert.equal(mega.unit?.amount, 1);
    assert.equal(mega.unit?.rolls, 1);
    assert.equal(mega.unit?.unit, "un");
    const compared = resolveProductWithPeers(mega, [], [triple]);
    assert.equal(compared.unit?.amount, 1);
    assert.equal(compared.unit?.rolls, 1);
    assert.equal(compared.unit?.unit, "un");
    assert.equal(compared.specs?.rolls?.value, 1);
  });

  it("un grupo sin stock publica priceRange null, también en la raíz", async () => {
    const rendipel = mapVtexProduct(
      {
        productId: "r",
        productName: "Rollo De Cocina Rendipel Con Precorte",
        brand: "RENDIPEL",
        items: [
          {
            itemId: "r",
            ean: "7790250092285",
            sellers: [{ sellerId: "1", commertialOffer: { Price: 64.99, ListPrice: 64.99, AvailableQuantity: 0, IsAvailable: false } }],
          },
        ],
      },
      "disco",
    );
    assert.ok(rendipel);
    assert.equal(rendipel.available, false);
    assert.equal(rendipel.price, null);
    const result: SearchResult = { store: "disco", storeName: "Disco", query: "7790250092285", products: [rendipel] };
    const groups = groupOffers([result]);
    assert.equal(groups[0]?.priceRange, null);
    const adapter: StoreAdapter = {
      id: "disco",
      name: "Disco",
      homepage: "https://example.test",
      loginRequiredToBuildCart: false,
      loginRequiredToPay: true,
      limitations: "",
      search: async () => result,
      getProduct: async () => rendipel,
      listLocations: async () => [],
    };
    const report = await compareSearch([adapter], "7790250092285", { limit: 4 });
    assert.equal(report.groups[0]?.priceRange, null);
    assert.equal(report.priceRange, null);
  });
});
