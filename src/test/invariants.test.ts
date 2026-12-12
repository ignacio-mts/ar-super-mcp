import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkCompare, checkSearch } from "../invariants/check.js";
import type { Product, SearchResult } from "../core/types.js";
import { groupByEan } from "../stores/compare.js";

function product(partial: Partial<Product> & Pick<Product, "name" | "price">): Product {
  const price = partial.price;
  return {
    store: partial.store || "dia",
    id: partial.id || partial.name,
    skuId: "1",
    url: "https://example.test/p",
    listPrice: partial.listPrice === undefined ? price : partial.listPrice,
    currency: "ARS",
    available: partial.available ?? true,
    stockReliable: true,
    promos: [],
    priceSource: {
      source: "commercialOffer",
      ...(price != null ? { sellingPrice: price, offerPrice: price } : {}),
      ...(partial.listPrice != null || price != null ? { listPrice: partial.listPrice === undefined ? price ?? undefined : partial.listPrice ?? undefined } : {}),
    },
    ...partial,
  };
}

describe("invariantes de fidelidad", () => {
  it("acepta un precio que coincide con el payload y un derivado del nombre", () => {
    const item = product({
      name: "Leche 1 l",
      price: 2000,
      sizeFromName: { amount: 1, unit: "l", source: "name" },
      derivedUnitPrice: { pricePerUnit: 2000, unit: "l", source: "derived" },
    });
    const result: SearchResult = {
      store: "dia",
      storeName: "Día",
      query: "leche",
      products: [item],
      priceRange: { minPrice: 2000, maxPrice: 2000 },
    };
    assert.deepEqual(checkSearch(result), []);
  });

  it("marca el precio que no es el del payload", () => {
    const item = product({ name: "Leche 1 l", price: 2000 });
    item.price = 1500;
    const result: SearchResult = {
      store: "dia",
      storeName: "Día",
      query: "leche",
      products: [item],
      priceRange: { minPrice: 1500, maxPrice: 1500 },
    };
    assert.equal(checkSearch(result).some((violation) => violation.code === "price-mismatch"), true);
  });

  it("el rango del grupo es el mínimo y máximo de góndola del mismo EAN", () => {
    const left = product({ store: "jumbo", name: "Leche 1 l", price: 3000, ean: "779" });
    const right = product({ store: "dia", name: "Leche 1 l", price: 2500, ean: "779" });
    const groups = groupByEan([
      { store: "jumbo", storeName: "Jumbo", query: "leche", products: [left] },
      { store: "dia", storeName: "Día", query: "leche", products: [right] },
    ]);
    assert.deepEqual(checkCompare(groups), []);
    groups[0].priceRange = { minPrice: 1, maxPrice: 2 };
    assert.equal(checkCompare(groups).some((violation) => violation.code === "group-range"), true);
  });
});
