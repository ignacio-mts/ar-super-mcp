import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { categoryFor, queryVariants, searchWithFallback } from "../core/fallback.js";
import type { Product } from "../core/types.js";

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

describe("búsqueda de respaldo", () => {
  it("arma variantes sin acento y en singular", () => {
    assert.deepEqual(queryVariants("papel higiénico"), ["papel higienico"]);
    assert.deepEqual(queryVariants("rollo de cocina"), []);
    assert.deepEqual(queryVariants("pañales"), ["panales", "panal"]);
    assert.ok(categoryFor("papel higienico")?.brands.includes("Higienol"));
    assert.ok(categoryFor("leche descremada")?.brands.includes("La Serenisima"));
    assert.equal(categoryFor("elite"), undefined);
  });

  it("si la categoría no responde, junta marcas y deduplica por EAN", async () => {
    const calls: string[] = [];
    const found = await searchWithFallback("papel higienico", 8, async (text) => {
      calls.push(text);
      if (text === "papel higienico" || text === "papel higienicos") return [];
      if (text === "Higienol") {
        return [product({ name: "Papel higiénico Higienol 4 un", ean: "7790250015536", brand: "Higienol" })];
      }
      if (text === "Elite") {
        return [
          product({ name: "Tablet Sky Elite", ean: "111", brand: "Sky" }),
          product({ name: "Papel higiénico Elite 4x30 m", ean: "7790250015536", brand: "Elite" }),
          product({ name: "Papel higiénico Elite 80 m", ean: "7793344904228", brand: "Elite" }),
        ];
      }
      if (text === "Campanita") return [product({ name: "Papel higiénico Campanita 4 u", ean: "7791070000078", brand: "Campanita" })];
      if (text === "Felpita") return [];
      return [];
    });
    assert.equal(found.matchedVia, "brand");
    assert.equal(found.fallbackQuery, "Higienol, Elite, Campanita");
    assert.deepEqual(
      found.products.map((item) => item.ean),
      ["7790250015536", "7791070000078", "7793344904228"],
    );
    assert.equal(found.products[0]?.fallbackQuery, "Higienol");
    assert.equal(found.products[2]?.fallbackQuery, "Elite");
    assert.equal(calls.includes("papel higienicos"), false);
    assert.equal(calls.includes("rollo de cocinas"), false);
    assert.equal(calls.filter((call) => call === "papel higienico").length, 1);
  });
});
