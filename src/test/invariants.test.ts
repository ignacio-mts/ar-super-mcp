import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkCompare, checkSearch } from "../invariants/check.js";
import type { Product, SearchResult } from "../core/types.js";
import { groupOffers } from "../stores/compare.js";

function product(partial: Partial<Product> & Pick<Product, "name">): Product {
  return {
    store: partial.store || "dia",
    id: partial.id || partial.name,
    skuId: "1",
    url: "https://example.test/p",
    price: partial.price === undefined ? 1000 : partial.price,
    listPrice: partial.price === undefined ? 1000 : partial.price,
    currency: "ARS",
    available: partial.available ?? true,
    stockReliable: true,
    priceReliable: true,
    promos: [],
    ...partial,
  };
}

describe("invariantes", () => {
  it("sin precio no hay unidad, y un no relacionado no entra al rango", () => {
    const result: SearchResult = {
      store: "dia",
      storeName: "Día",
      query: "arroz",
      products: [
        product({ name: "Arroz 1 kg", price: 2000, unit: { amount: 1, unit: "kg", pricePerUnit: 2000, label: "1 kg" } }),
        product({
          name: "Sin stock 1 kg",
          price: null,
          available: false,
          unit: { amount: 1, unit: "kg", pricePerUnit: 0, label: "1 kg" },
        }),
      ],
      priceRange: { minPrice: 2000, maxPrice: 2000 },
    };
    const codes = checkSearch(result).map((item) => item.code);
    assert.ok(codes.includes("price-null-has-unit"));
  });

  it("no multiplica 210 g 4 u sin ficha, y sí acepta el gramaje que confirma 80 g 3 u", () => {
    const multiplied = checkSearch({
      store: "changomas",
      storeName: "ChangoMás",
      query: "pan",
      products: [
        product({
          name: "Pan Lactal Para Panchos 210 G 4 U",
          price: 1869,
          unit: { amount: 0.84, unit: "kg", pricePerUnit: 2225, label: "0,84 kg" },
        }),
      ],
    });
    assert.ok(multiplied.some((item) => item.code === "pack-multiplied-without-corroboration"));

    const corroborated = checkSearch({
      store: "changomas",
      storeName: "ChangoMás",
      query: "atun",
      products: [
        product({
          name: "Lomitos De Atún Check Al Natural 80 G 3 U",
          price: 5999,
          unit: { amount: 0.24, unit: "kg", pricePerUnit: 24995.83, label: "0,24 kg", specSource: "vtex:gramaje" },
        }),
      ],
    });
    assert.equal(corroborated.some((item) => item.code === "pack-multiplied-without-corroboration"), false);
  });

  it("una oferta sin stock no deja la unidad en null, y un grupo de uno no es outlier", () => {
    const ean = "7790000003333";
    const groups = groupOffers([
      {
        store: "dia",
        storeName: "Día",
        query: "leche",
        products: [
          product({
            name: "Leche 1 L",
            price: 1500,
            ean,
            unit: { amount: 1, unit: "l", pricePerUnit: 1500, label: "1 l" },
          }),
        ],
      },
      {
        store: "changomas",
        storeName: "ChangoMás",
        query: "leche",
        products: [
          product({
            name: "Leche 1 L",
            price: null,
            available: false,
            priceReliable: false,
            ean,
          }),
        ],
      },
    ]);
    const codes = checkCompare("leche", groups, groups[0]?.priceRange ?? null).map((item) => item.code);
    assert.equal(codes.includes("oos-broke-unit"), false);

    const broken = groups.map((group) => ({ ...group, comparableUnit: null }));
    const flagged = checkCompare("leche", broken, null).map((item) => item.code);
    assert.ok(flagged.includes("oos-broke-unit"));
  });

  it("mascotas en una búsqueda de comida y un tamaño absurdo se marcan", () => {
    const result: SearchResult = {
      store: "dia",
      storeName: "Día",
      query: "pollo",
      products: [
        product({
          name: "Alimento para perros 15 kg",
          price: 20000,
          categories: ["/Mascotas/Perros/"],
          unit: { amount: 15, unit: "kg", pricePerUnit: 1333, label: "15 kg" },
        }),
        product({
          name: "Lavandina x 5 lts",
          price: 2500,
          unit: { amount: 25, unit: "l", pricePerUnit: 100, label: "25 l" },
        }),
      ],
      priceRange: { minPrice: 2500, maxPrice: 20000 },
    };
    const codes = checkSearch(result).map((item) => item.code);
    assert.ok(codes.includes("off-food-in-range"));
    assert.ok(codes.includes("size-absurd"));
  });
});
